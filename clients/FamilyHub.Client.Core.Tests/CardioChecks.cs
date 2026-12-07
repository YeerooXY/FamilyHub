using FamilyHub.Client.Core;

internal static class CardioChecks
{
    public static async Task<int> RunAsync()
    {
        var assertions = 0;
        void Check(bool condition, string message)
        {
            if (!condition) throw new InvalidOperationException(message);
            assertions++;
        }

        var plan = new CardioProgram("Walk, run, walk", [new(60, 4), new(120, 8.5, 2), new(60, 4)]);
        var editor = new CardioProgramEditor();
        editor.Load(plan);
        var first = editor.Rows[0];
        Check(editor.Move(0, 1) && editor.IndexOf(first.Id) == 1 && !editor.Move(0, -1), "Reorder keeps the moved row identity and respects the boundary");
        var duplicate = editor.Duplicate(1);
        Check(duplicate is not null && duplicate.Id != first.Id && duplicate.Block == first.Block && editor.Rows[2] == duplicate, "Duplicate follows the source with its own identity");
        editor.Remove(2);
        Check(editor.IndexOf(duplicate!.Id) == -1, "A late action cannot target a row that was deleted");
        editor.Update(1, new(90, 4.1, 0.5));
        Check(editor.Program.Blocks[1] == new CardioBlock(90, 4.1, 0.5) && plan.Blocks[0] == first.Block, "Editing a draft does not mutate the loaded plan");
        Check(CardioProgramEditor.ValidProgram(plan) && !CardioProgramEditor.ValidBlock(new(10, 4.15)) &&
              !CardioProgramEditor.ValidBlock(new(9, 4)) && !CardioProgramEditor.ValidBlock(new(10, double.NaN)) &&
              !CardioProgramEditor.ValidBlock(new(10, 4, 15.1)), "Validate block ranges and tenths of a km/h");
        while (editor.CanAdd) editor.Add(CardioProgramEditor.DefaultBlock);
        Check(editor.Rows.Count == 40 && editor.Duplicate(0) is null && editor.Add(first.Block) is null, "Forty-block limit applies to both insert actions");
        Check(CardioProfile.Points(plan).SequenceEqual([(0, 4.0), (60, 4.0), (60, 8.5), (180, 8.5), (180, 4.0), (240, 4.0)]),
            "The speed plot follows actual durations and has a vertical change at each boundary");

        var started = DateTimeOffset.FromUnixTimeSeconds(1796000000);
        var complete = await Run(plan, started);
        Check(complete.Runner.Result is { Seconds: 240, StoppedEarly: false } full &&
              full.When == started && Math.Abs(full.Kcal - plan.Kilocalories(80)) < 1e-8, "Completed results use the start time, all seconds, and all calories");
        Check(complete.Fake.Writes.SequenceEqual(["00", "07", "029001", "030000", "025203", "031400", "029001", "030000", "0801"]),
            "Run applies speed and incline per block in order and stops after the last block");
        Check(complete.Session.State == TreadmillState.Ready && complete.Clock.WallSeconds == 4, "240 workout seconds take four seconds on the 60x clock");

        foreach (var reason in new[] { CardioRunner.Ending.User, CardioRunner.Ending.SafetyKey, CardioRunner.Ending.LinkLost })
        {
            var stopped = await Run(plan, started, reason);
            Check(stopped.Runner.EndedBy == reason && stopped.Runner.Result is { Seconds: 75, StoppedEarly: true } partial &&
                  Math.Abs(partial.Kcal - plan.Kilocalories(80, 75)) < 1e-8, $"{reason} saves the partial block and calories");
            Check(stopped.Fake.Writes.Contains("0801") == (reason == CardioRunner.Ending.User) &&
                  stopped.Fake.Writes.Count(command => command.StartsWith("02", StringComparison.Ordinal)) == 2,
                $"{reason} never applies later blocks and sends Stop only when the belt needs it");
        }

        var disconnected = await Run(plan, started, CardioRunner.Ending.LinkLost, disconnect: true);
        Check(disconnected.Runner.EndedBy == CardioRunner.Ending.LinkLost && disconnected.Runner.Result is { Seconds: 75 },
            "Disconnecting the session ends the active block immediately");

        var beforeStart = new CardioRunner(complete.Session, plan, 80, new FastClock(), () => started);
        var commandCount = complete.Fake.Writes.Count;
        beforeStart.RequestStop();
        Check(await beforeStart.RunAsync() is null && beforeStart.EndedBy == CardioRunner.Ending.User &&
              complete.Fake.Writes.Count == commandCount, "Stop before startup sends no treadmill commands");

        var retry = await Run(plan, started, CardioRunner.Ending.User, refuseStop: true);
        Check(retry.Runner.StopUnconfirmed && retry.Session.State == TreadmillState.Running, "An unconfirmed stop remains actionable");
        retry.Fake.RefuseStop = false;
        await retry.Runner.RetryStopAsync();
        Check(!retry.Runner.StopUnconfirmed && retry.Session.State == TreadmillState.Ready, "Stop can be retried after a refused command");

        var physicalStop = await Run(plan, started, CardioRunner.Ending.User, refuseStop: true);
        var writesBeforeKey = physicalStop.Fake.Writes.Count;
        physicalStop.Fake.PullKey();
        await physicalStop.Runner.RetryStopAsync();
        Check(!physicalStop.Runner.StopUnconfirmed && physicalStop.Fake.Writes.Count == writesBeforeKey,
            "A safety-key stop confirms the belt stopped without requiring another command");

        var limited = await Run(new("Steep", [new(60, 25, 2.4)]), started);
        Check(limited.Runner.Result is { } adjusted && Math.Abs(adjusted.Kcal - new CardioProgram("Steep", [new(60, 20, 2)]).Kilocalories(80)) < 1e-8,
            "Energy uses the speed and incline the treadmill accepted");

        var countdown = await Run(plan, started, ignoreFirstSpeed: true);
        Check(countdown.Fake.Writes.Count(command => command == "029001") == 3 && countdown.Session.Reading?.SpeedKmh == 4.0,
            "A speed the belt ignored during its countdown is sent again until the belt reports it");
        Check(countdown.Runner.Result is { Seconds: 240, StoppedEarly: false }, "Resending the speed keeps the program's timing");
        return assertions;
    }

    static async Task<(CardioRunner Runner, TreadmillSession Session, FakeTreadmill Fake, FastClock Clock)> Run(
        CardioProgram program, DateTimeOffset start, CardioRunner.Ending? interrupt = null, bool refuseStop = false, bool disconnect = false, bool ignoreFirstSpeed = false)
    {
        var fake = new FakeTreadmill { RefuseStop = refuseStop, IgnoreFirstSpeed = ignoreFirstSpeed };
        var session = new TreadmillSession(fake);
        await session.ConnectAsync("test");
        var clock = new FastClock();
        var runner = new CardioRunner(session, program, 80, clock, () => start);
        if (interrupt is not null)
        {
            clock.Interrupt = async () =>
            {
                if (disconnect) await session.DisconnectAsync();
                else if (interrupt == CardioRunner.Ending.LinkLost) fake.Lose();
                else if (interrupt == CardioRunner.Ending.SafetyKey) fake.PullKey();
                else runner.RequestStop();
            };
        }
        await runner.RunAsync();
        return (runner, session, fake, clock);
    }

    sealed class FastClock : IBeepClock
    {
        public double WallSeconds { get; private set; }
        public Func<Task>? Interrupt { get; set; }
        public double Now() => WallSeconds * 60;

        public async Task WaitUntil(double seconds, CancellationToken cancel)
        {
            if (Interrupt is { } action && seconds > 75)
            {
                WallSeconds = 75.0 / 60;
                await action();
            }
            cancel.ThrowIfCancellationRequested();
            WallSeconds = seconds / 60;
        }
    }

    sealed class FakeTreadmill : ITreadmillTransport
    {
        public List<string> Writes { get; } = [];
        public bool RefuseStop { get; set; }
        /// <summary>Like a treadmill counting down after Start: the first speed command is accepted but not applied.</summary>
        public bool IgnoreFirstSpeed { get; set; }
        bool speedIgnored;
        Action<byte[]>? status, control, data;

        public event Action? ConnectionLost;
        public void Lose() => ConnectionLost?.Invoke();
        public void PullKey() => status?.Invoke([0x03]);
        public Task<IReadOnlyList<TreadmillDevice>> ScanAsync(TimeSpan duration, CancellationToken cancel) =>
            Task.FromResult<IReadOnlyList<TreadmillDevice>>([]);
        public Task ConnectAsync(string deviceId, CancellationToken cancel) => Task.CompletedTask;
        public Task DisconnectAsync() => Task.CompletedTask;
        public Task<byte[]?> ReadAsync(string uuid, CancellationToken cancel) => Task.FromResult<byte[]?>(null);

        public Task SubscribeAsync(string uuid, Action<byte[]> onValue, CancellationToken cancel)
        {
            if (uuid == Ftms.ControlPointUuid) control = onValue;
            if (uuid == Ftms.MachineStatusUuid) status = onValue;
            if (uuid == Ftms.TreadmillDataUuid) data = onValue;
            return Task.CompletedTask;
        }

        public Task WriteControlAsync(byte[] command, CancellationToken cancel)
        {
            Writes.Add(Convert.ToHexString(command));
            control?.Invoke([0x80, command[0], (byte)(RefuseStop && command[0] == 0x08 ? 0x05 : 0x01)]);
            // The belt reports its speed: 1 km/h once started, then each speed it applies.
            if (command[0] == 0x07) data?.Invoke([0x00, 0x00, 0x64, 0x00]);
            if (command[0] == 0x02 && !(IgnoreFirstSpeed && !speedIgnored)) data?.Invoke([0x00, 0x00, command[1], command[2]]);
            if (command[0] == 0x02) speedIgnored = true;
            return Task.CompletedTask;
        }
    }
}
