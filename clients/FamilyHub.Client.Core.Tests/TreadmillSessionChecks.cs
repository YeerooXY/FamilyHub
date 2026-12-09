using FamilyHub.Client.Core;

internal static class TreadmillSessionChecks
{
    sealed class FakeTreadmill : ITreadmillTransport
    {
        public readonly List<byte[]> Writes = [];
        public Func<byte[], byte[]?> Respond = data => [0x80, data[0], 0x01];
        public Action<byte[]>? Data, Control, Status;
        public bool Disconnected;
        public event Action? ConnectionLost;
        public Task<IReadOnlyList<TreadmillDevice>> ScanAsync(TimeSpan duration, CancellationToken cancel) =>
            Task.FromResult<IReadOnlyList<TreadmillDevice>>([new("EC:AC:29:0C:D8:5A", "FS-26BC5F", -50)]);
        public Task ConnectAsync(string deviceId, CancellationToken cancel) => Task.CompletedTask;
        public Task DisconnectAsync() { Disconnected = true; return Task.CompletedTask; }
        public Task<byte[]?> ReadAsync(string uuid, CancellationToken cancel) => Task.FromResult<byte[]?>(uuid switch
        {
            Ftms.SpeedRangeUuid => [0x50, 0x00, 0xD0, 0x07, 0x0A, 0x00],
            Ftms.InclineRangeUuid => [0x00, 0x00, 0x96, 0x00, 0x0A, 0x00],
            _ => null
        });
        public Task SubscribeAsync(string uuid, Action<byte[]> onValue, CancellationToken cancel)
        {
            if (uuid == Ftms.TreadmillDataUuid) Data = onValue;
            else if (uuid == Ftms.ControlPointUuid) Control = onValue;
            else if (uuid == Ftms.MachineStatusUuid) Status = onValue;
            return Task.CompletedTask;
        }
        public Task WriteControlAsync(byte[] data, CancellationToken cancel)
        {
            Writes.Add(data);
            if (Respond(data) is { } reply) Control?.Invoke(reply);
            return Task.CompletedTask;
        }
        public void Lose() => ConnectionLost?.Invoke();
    }

    public static async Task<int> RunAsync()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }
        string Hex(byte[] bytes) => Convert.ToHexString(bytes);
        var timeout = TimeSpan.FromMilliseconds(150);

        var fake = new FakeTreadmill();
        var session = new TreadmillSession(fake, timeout);
        var stops = new List<TreadmillStop>();
        session.StoppedExternally += stops.Add;
        await session.ConnectAsync("EC:AC:29:0C:D8:5A");
        Check(session.State == TreadmillState.Ready && Hex(fake.Writes[0]) == "00", "Connecting requests control and becomes ready");
        Check(session.Speeds == new SpeedRange(0.8, 20.0, 0.1) && session.Inclines == new InclineRange(0, 15, 1), "Limits are read from the treadmill");

        Check(await session.SetSpeedAsync(3.0) == 3.0 && Hex(fake.Writes[^1]) == "022C01", "A speed is sent with both bytes and its sent value is returned");
        Check(await session.SetSpeedAsync(25) == 20.0 && Hex(fake.Writes[^1]) == "02D007", "A speed above the treadmill maximum is limited");
        session.SpeedLimitKmh = 10.1;
        Check(await session.SetSpeedAsync(17.5) == 10.1 && Hex(fake.Writes[^1]) == "02F203", "The user's speed limit applies before sending");
        Check(await session.SetInclineAsync(40) == 15 && Hex(fake.Writes[^1]) == "039600", "Incline is limited to the treadmill maximum");

        await session.StartAsync();
        Check(session.State == TreadmillState.Running && Hex(fake.Writes[^1]) == "07", "Start begins running");
        fake.Data!([0x0C, 0x04, 0x40, 0x01, 0xD2, 0x04, 0x00, 0x14, 0x00, 0x00, 0x00, 0x84, 0x03]);
        Check(session.Reading is { SpeedKmh: 3.2, DistanceMeters: 1234 }, "A data notification updates the reading");

        fake.Status!([0x03]);
        Check(session.State == TreadmillState.Ready && stops.SequenceEqual([TreadmillStop.SafetyKey]) && session.LastStop == TreadmillStop.SafetyKey,
            "The safety key stops the session and is reported");

        // Stopping from the app is not an external stop, even if the treadmill announces it first.
        await session.StartAsync();
        fake.Respond = data => { if (data[0] == 0x08) fake.Status!([0x02, 0x01]); return [0x80, data[0], 0x01]; };
        await session.StopAsync();
        Check(stops.Count == 1 && session.State == TreadmillState.Ready && session.LastStop == TreadmillStop.User, "A stop from the app is not reported as external");
        fake.Respond = data => [0x80, data[0], 0x01];

        // A console stop while running is external.
        await session.StartAsync();
        fake.Status!([0x02, 0x01]);
        Check(stops.Count == 2 && stops[1] == TreadmillStop.User, "A console stop is reported");

        // A refused command reports why, in words that say what to do.
        fake.Respond = data => [0x80, data[0], 0x05];
        var refused = await Assert.ThrowsAsync<TreadmillException>(() => session.SetSpeedAsync(4));
        Check(refused.Result == FtmsResult.NotPermitted && refused.Message.Contains("other apps"), "A refused command explains what to do");

        // No answer ends in an error, and a stop is retried once.
        fake.Respond = _ => null;
        var silent = await Assert.ThrowsAsync<TreadmillException>(() => session.SetSpeedAsync(4));
        Check(silent.Message.Contains("did not answer"), "A silent treadmill produces a clear error");
        fake.Respond = data => [0x80, data[0], 0x01];
        await session.StartAsync();
        var writesBefore = fake.Writes.Count; var attempts = 0;
        fake.Respond = data => data[0] == 0x08 && ++attempts == 1 ? null : [0x80, data[0], 0x01];
        await session.StopAsync();
        Check(fake.Writes.Count - writesBefore == 2 && session.LastStop == TreadmillStop.User, "A stop that gets no answer is sent again");

        // Losing the link while running is reported.
        fake.Respond = data => [0x80, data[0], 0x01];
        await session.StartAsync();
        fake.Lose();
        Check(session.State == TreadmillState.Lost && stops[^1] == TreadmillStop.LinkLost, "A lost link while running is reported");
        await session.DisconnectAsync();
        Check(fake.Disconnected && session.State == TreadmillState.Disconnected, "Disconnecting releases the treadmill");

        // A beep test: countdown walk, level speeds on time, stop at any moment, and a finished test with a cooldown.
        async Task<(BeepAttempt? Attempt, FakeTreadmill Fake, BeepTestRunner Runner, TreadmillSession Session)> RunBeep(BeepTestPlan plan, double? stopAt, Action<FakeTreadmill>? atStop = null)
        {
            var treadmill = new FakeTreadmill(); var current = new TreadmillSession(treadmill, timeout);
            await current.ConnectAsync("EC:AC:29:0C:D8:5A");
            double clockNow = 0; BeepTestRunner? runner = null;
            runner = new BeepTestRunner(current, plan, "alex", 3, () => clockNow, (at, token) =>
            {
                if (stopAt is { } limit && at > limit && clockNow < limit) { clockNow = limit; atStop?.Invoke(treadmill); if (atStop is null) runner!.RequestStop(); }
                token.ThrowIfCancellationRequested();
                clockNow = Math.Max(clockNow, at); return Task.CompletedTask;
            }, () => DateTimeOffset.FromUnixTimeSeconds(1796000000));
            return (await runner.RunAsync(), treadmill, runner, current);
        }
        var gentlePlan = BeepTestPlan.Gentle;
        var done = await RunBeep(gentlePlan, null);
        var doneSpeeds = done.Fake.Writes.Where(w => w[0] == 0x02).Select(w => (w[1] | w[2] << 8) / 100.0).ToList();
        Check(done.Attempt is { StoppedBy: BeepStop.Ceiling, Level: 22 } && doneSpeeds[0] == 4.0 && doneSpeeds[1] == 8.0 && doneSpeeds[^2] == 10.1 && doneSpeeds[^1] == 4.0, "A finished test walks, runs each level's speed, ends at 10.1 and cools down at a walk");
        Check(doneSpeeds.Count == 2 + 21 + 1 && Hex(done.Fake.Writes[^1]) == "0801" && done.Session.State == TreadmillState.Ready, "Every level changes the speed once and the belt is stopped at the end");
        var halfway = await RunBeep(gentlePlan, 430);
        Check(halfway.Attempt is { StoppedBy: BeepStop.Runner } stopped && stopped.Label == "7.5" && stopped.Meters == stopped.TotalShuttles * 20 && Hex(halfway.Fake.Writes[^1]) == "0801", "Stop saves the level and shuttle reached and stops the belt at once");
        var countdown = await RunBeep(gentlePlan, 4);
        Check(countdown.Attempt is null && Hex(countdown.Fake.Writes[^1]) == "0801" && countdown.Runner.Phase == BeepPhase.Finished, "Stopping during the countdown saves nothing and stops the belt");
        var safety = await RunBeep(gentlePlan, 200, fake => fake.Status!([0x03]));
        Check(safety.Attempt is { StoppedBy: BeepStop.Safety } && safety.Attempt.Level < 22, "A safety key pull ends the attempt where it stands");
        var lost = await RunBeep(gentlePlan, 200, fake => fake.Lose());
        Check(lost.Attempt is { StoppedBy: BeepStop.Disconnected }, "A lost link ends the attempt and is recorded");
        var beeps = done.Runner.Beeps();
        Check(beeps.Count == Enumerable.Range(1, 22).Sum(gentlePlan.ShuttlesInLevel) && beeps[0] == (0, true) && beeps.Count(b => b.LevelStart) == 22 && Math.Abs(beeps[1].At - gentlePlan.ShuttleSeconds(1)) < 1e-9, "Beep schedule has one beep per shuttle and a flag on each level start");
        Check(done.Runner.TotalSeconds > 1300 && done.Runner.LevelStart(2) == gentlePlan.ShuttleSeconds(1) * gentlePlan.ShuttlesInLevel(1), "Level starts follow the shuttle lengths");
        return checks + TreadmillHeartEstimateChecks.Run();
    }

    static class Assert
    {
        public static async Task<T> ThrowsAsync<T>(Func<Task> action) where T : Exception
        {
            try { await action(); } catch (T error) { return error; }
            throw new Exception($"Expected {typeof(T).Name}");
        }
    }
}
