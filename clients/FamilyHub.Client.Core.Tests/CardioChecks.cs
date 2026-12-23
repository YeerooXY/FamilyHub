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

        // A run after a steep walk starts flat: the deck goes down before the walk ends (owner, 23 Dec 2026).
        CardioBlock steep = new(120, 5, 10), flat = new(60, 9, 0);
        Check(CardioRunner.LowerEarly(steep, flat) == 20 && CardioRunner.LowerEarly(steep with { InclinePercent = 15 }, flat) == 30
              && CardioRunner.LowerEarly(steep with { Seconds = 20 }, flat) == 10, "the deck gets 2 seconds a percent, up to 30 and half the section");
        Check(CardioRunner.LowerEarly(flat, steep) == 0 && CardioRunner.LowerEarly(steep, flat with { SpeedKmh = 4 }) == 0, "going up, or down to a slower walk, changes at the section");
        var early = await Run(new("Hill, run", [steep, flat]), started);
        Check(early.Fake.Writes.SequenceEqual(["00", "07", "02F401", "036400", "030000", "028403", "030000", "0801"]), "the incline goes down before the speed goes up, got " + string.Join(" ", early.Fake.Writes));
        Check(early.Runner.Result is { Seconds: 180, StoppedEarly: false } hill && hill.Kcal < new CardioProgram("", [steep, flat]).Kilocalories(80)
              && Math.Abs(hill.Kcal - new CardioProgram("", [new(100, 5, 10), new(20, 5, 0), flat]).Kilocalories(80)) < 1, "the program keeps its time and counts the flat end of the walk");

        var countdown = await Run(plan, started, ignoreFirstSpeed: true);
        Check(countdown.Fake.Writes.Count(command => command == "029001") == 3 && countdown.Session.Reading?.SpeedKmh == 4.0,
            "A speed the belt ignored during its countdown is sent again until the belt reports it");
        Check(countdown.Runner.Result is { Seconds: 240, StoppedEarly: false }, "Resending the speed keeps the program's timing");
        await PauseChecks(Check, started);
        await HeartRateChecks(Check, started);
        return assertions;
    }

    static async Task PauseChecks(Action<bool, string> check, DateTimeOffset started)
    {
        foreach (var restart in new[] { true, false })
        {
            var fake = new FakeTreadmill();
            var session = new TreadmillSession(fake);
            await session.ConnectAsync("test");
            var clock = new FastClock();
            var plan = new CardioProgram("Walk", [new(120, 4)]);
            var runner = new CardioRunner(session, plan, 80, clock, () => started);
            clock.Interrupt = async () =>
            {
                clock.Interrupt = null;
                await runner.StepAsync(false, 1);
                var held = runner.Position;
                await runner.TogglePauseAsync();
                check(runner.Paused && session.State == TreadmillState.Paused && fake.Writes[^1] == "0802",
                    "Pause sends FTMS pause and retains the program");
                clock.Advance(10);
                check(runner.Position == held, "Pause freezes section time, distance and energy");
                if (restart)
                {
                    await runner.TogglePauseAsync();
                    check(!runner.Paused && runner.Position == held && fake.Writes.TakeLast(3).SequenceEqual(["07", "02C201", "030000"]),
                        "Resume restores the adjusted belt speed and the frozen position");
                }
                else fake.PullKey();
            };
            await runner.RunAsync();
            check(runner.EndedBy == (restart ? CardioRunner.Ending.Completed : CardioRunner.Ending.SafetyKey) &&
                  runner.Result?.Seconds == (restart ? 120 : 75), "The saved duration excludes time spent paused");
            check(fake.Writes.Count(command => command == "07") == (restart ? 2 : 1),
                "A safety-key event while paused never starts the belt again");
        }
    }

    // Heart rate control: the rules on their own, then a run on the fake treadmill.
    static async Task HeartRateChecks(Action<bool, string> Check, DateTimeOffset started)
    {
        var easy = HeartRateControl.Target("easy", 30)!;
        Check(easy is { Low: 129, High: 140 } && HeartRateControl.Target("hard", 30) is { Low: 152, High: 169 } && HeartRateControl.Target("off", 30) is null,
            "Heart rate bands come from the reserve: easy 129 to 140 and hard 152 to 169 bpm at 30");
        Check(HeartRateControl.Next(easy, 30, 6, 6, 100, 30, 30) is null, "No change before the heart has settled into the section");
        Check(HeartRateControl.Next(easy, 30, 6, 6, 100, 50, 50) == 6.3 && HeartRateControl.Next(easy, 30, 6, 6, 150, 50, 50) == 5.7
            && HeartRateControl.Next(easy, 30, 6, 6, 135, 50, 50) is null, "Below the band the belt speeds up a step, above it slows, inside it holds");
        Check(HeartRateControl.Next(easy, 30, 6, 6.3, 100, 60, 10) is null, "Changes wait 20 seconds for the heart to respond");
        Check(HeartRateControl.Next(easy, 30, 6, 7.8, 100, 300, 60) is null && HeartRateControl.Next(easy, 30, 6, 3, 160, 300, 60) is null,
            "The speed stays between half and 1.3 times the plan");
        Check(HeartRateControl.Next(easy, 30, 6, 7, 178, 5, 12) == 6 && HeartRateControl.Next(easy, 30, 6, 7, 178, 5, 3) is null,
            "Close to the maximum the belt slows by 1 km/h at once, at most every 10 seconds");
        Check(HeartRateControl.Next(easy, 30, 6, 7.2, null, 300, 60) == 6 && HeartRateControl.Next(easy, 30, 6, 6, null, 300, 60) is null,
            "Without a fresh heart rate a belt above the plan returns to it");
        Check(HeartRateControl.Next(easy, 30, 6, 4.8, null, 300, 60) is null && HeartRateControl.Next(easy, 30, 6, 4.8, 12, 300, 60) is null
              && HeartRateControl.Next(easy, 30, 6, 4.8, 255, 300, 60) is null,
            "A lost or unbelievable reading never speeds up a belt the controller slowed");

        var plan = new CardioProgram("Easy hold", [new CardioBlock(300, 6)]);
        var low = await Run(plan, started, target: easy, heart: _ => 110);
        var speeds = low.Fake.Writes.Where(command => command.StartsWith("02", StringComparison.Ordinal))
            .Select(command => Convert.ToInt32(command[4..6] + command[2..4], 16) / 100.0).ToList();
        Check(speeds.First() == 6 && speeds.Last() == 7.8 && speeds.Zip(speeds.Skip(1)).All(pair => pair.Second - pair.First <= 0.31),
            "A low heart rate raises the belt in small steps up to 1.3 times the plan: " + string.Join(",", speeds));
        Check(low.Runner.Result is { Seconds: 300, StoppedEarly: false } result && result.Kcal > plan.Kilocalories(80, 300) + 1,
            "Calories follow the faster belt");
        var steady = await Run(plan, started, target: easy, heart: _ => 135);
        Check(steady.Fake.Writes.Count(command => command.StartsWith("02", StringComparison.Ordinal)) == 1
              && Math.Abs(steady.Runner.Result!.Kcal - plan.Kilocalories(80, 300)) < 1e-8, "Inside the band the planned speed holds");
    }

    static async Task<(CardioRunner Runner, TreadmillSession Session, FakeTreadmill Fake, FastClock Clock)> Run(
        CardioProgram program, DateTimeOffset start, CardioRunner.Ending? interrupt = null, bool refuseStop = false, bool disconnect = false, bool ignoreFirstSpeed = false,
        HeartRateTarget? target = null, Func<double, int?>? heart = null)
    {
        var fake = new FakeTreadmill { RefuseStop = refuseStop, IgnoreFirstSpeed = ignoreFirstSpeed };
        var session = new TreadmillSession(fake);
        await session.ConnectAsync("test");
        var clock = new FastClock();
        var runner = new CardioRunner(session, program, 80, clock, () => start) { Target = target, HeartRate = heart is null ? null : () => heart(clock.Now()), Age = 30 };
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
        public void Advance(double seconds) => WallSeconds += seconds / 60;

        public async Task WaitUntil(double seconds, CancellationToken cancel)
        {
            if (Interrupt is { } action && seconds > 75)
            {
                WallSeconds = 75.0 / 60;
                await action();
            }
            cancel.ThrowIfCancellationRequested();
            WallSeconds = Math.Max(WallSeconds, seconds / 60);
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
