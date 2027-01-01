using FamilyHub.Client.Core;

// Heart rate links during a workout: stale readings are hidden, and a dropped link comes back by itself while a workout is open.
internal static class HeartRateChecks
{
    sealed class FakeStrap : IHeartRateTransport
    {
        public int Connects, FailNext;
        public Action<int>? Beat;
        public event Action? ConnectionLost;
        public Task<IReadOnlyList<FoundDevice>> ScanAsync(TimeSpan duration, CancellationToken cancel) => Task.FromResult<IReadOnlyList<FoundDevice>>([]);
        public Task ConnectAsync(string deviceId, Action<int> onBpm, CancellationToken cancel)
        {
            Connects++;
            if (FailNext-- > 0) throw new InvalidOperationException("out of range");
            Beat = onBpm;
            return Task.CompletedTask;
        }
        public Task<int?> BatteryAsync(CancellationToken cancel) => Task.FromResult<int?>(80);
        public Task DisconnectAsync() => Task.CompletedTask;
        public void Drop() => ConnectionLost?.Invoke();
    }

    public static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); checks++; }
        var strap = new FakeStrap();
        var heart = new HeartRateSession(strap) { RetryDelay = _ => TimeSpan.FromMilliseconds(5) };
        heart.ConnectAsync("strap").GetAwaiter().GetResult();
        strap.Beat!(120);
        Check(heart.FreshBpm == 120, "a new reading shows");

        // Without a workout open a dropped link stays down.
        strap.Drop();
        Thread.Sleep(60);
        Check(heart.State == HeartRateState.Lost && strap.Connects == 1, "no retry outside a workout");

        // During a workout it retries until the strap answers again, then readings flow.
        heart.KeepConnected = true;
        heart.ConnectAsync("strap").GetAwaiter().GetResult();
        strap.FailNext = 2;
        var before = strap.Connects;
        strap.Drop();
        for (var wait = 0; wait < 100 && heart.State != HeartRateState.Connected; wait++) Thread.Sleep(10);
        Check(heart.State == HeartRateState.Connected && strap.Connects == before + 3, $"reconnects after two failures, tried {strap.Connects - before}");
        strap.Beat!(131);
        Check(heart.FreshBpm == 131, "readings flow after the reconnect");

        // Disconnecting on purpose stops the retries.
        heart.DisconnectAsync().GetAwaiter().GetResult();
        before = strap.Connects;
        strap.Drop();
        Thread.Sleep(60);
        Check(strap.Connects == before, "no retry after a deliberate disconnect");

        // The average and highest over an exercise come from its own readings; too few readings, or none in that time, give nothing.
        var from = DateTimeOffset.UtcNow;
        heart.ConnectAsync("strap").GetAwaiter().GetResult();
        foreach (var bpm in new[] { 120, 130, 10, 140 }) strap.Beat!(bpm);
        Check(heart.Trace(from, DateTimeOffset.UtcNow) is null, "a few readings give no average, and 10 bpm is no reading");
        foreach (var bpm in new[] { 150, 161 }) strap.Beat!(bpm);
        var until = DateTimeOffset.UtcNow;
        Check(heart.Trace(from, until)?.Stats == new HeartStats(140, 161), $"average and highest, got {heart.Trace(from, until)?.Stats}");
        strap.Drop();
        Check(heart.Trace(from, until)?.Stats == new HeartStats(140, 161), "a dropped link keeps the readings");
        Check(heart.Trace(until.AddMinutes(1), until.AddMinutes(2)) is null, "another exercise has its own readings");

        // The line to draw: a machine's own readings count only while no strap sends, the highest reading stays on it, and a gap breaks it.
        heart.Note(200);
        Check(heart.Trace(from, DateTimeOffset.UtcNow) is { Stats.Max: 161 or 200 }, "a line from the readings");
        var began = DateTimeOffset.FromUnixTimeSeconds(1796000000);
        var beats = Enumerable.Range(0, 2400).Where(second => second is < 600 or > 900).Select(second => (began.AddSeconds(second), second == 1234 ? 181 : 120 + second / 60)).ToList();
        var drawn = HeartTrace.From(beats, began, began.AddMinutes(41))!;
        Check(drawn.Points.Count <= HeartTrace.MaxPoints && drawn.Seconds == 2399 && drawn.Stats.Max == 181 && drawn.Peak == new HeartPoint(1234, 181), $"the highest reading stays on the line, got {drawn.Peak}");
        Check(drawn.Points.Count(point => point.Break) == 1 && drawn.Points.Single(point => point.Break).Second is >= 900 and < 925, "five minutes without a reading break the line once");
        Check(HeartTrace.From([.. beats.Select(beat => (beat.Item1.AddHours(-3), 100)), .. beats], began.AddHours(-3), began.AddMinutes(41)) is { Seconds: 2399, Stats.Max: 181 } late && late.Points[0].Second == 0, "a morning workout is not drawn with the evening's");
        Check(HeartTrace.From(beats[..4], began, began.AddMinutes(1)) is null, "four readings are no line");

        // The line is saved too, with its gap, and a day joins its exercises and the run right after them, not an evening run.
        LiftLog Measured(int after, int bpm) => new(began.AddMinutes(after), "Bench press", [new LoggedSet(60, 8, 2, false)], Heart: new(bpm, bpm + 9), HeartLine: [new(0, bpm), new(200, bpm + 9), new(500, bpm, true)]);
        var saved = FitnessRecords.Lift(Measured(0, 110)).ToEntry().ToLiftLog();
        Check(saved.HeartLine!.SequenceEqual(Measured(0, 110).HeartLine!), "a saved line comes back with its gap");
        CardioRun Ran(int after) => new(began.AddMinutes(after), "Hills", 600, 90, 78, false, new(150, 172), [new(0, 130), new(600, 172)]);
        var joined = HeartTrace.Joined([Measured(9, 120), saved], [FitnessRecords.Cardio(Ran(20)).ToEntry().ToCardioRun(), Ran(300)])!;
        Check(joined.Seconds == 1800 && joined.Peak == new HeartPoint(1800, 172) && joined.Points.Count == 8 && joined.Stats.Average == 128, $"a day's line, got {joined.Seconds}, {joined.Peak}, {joined.Stats}");
        // The summary of a second workout waits for its own heart rate instead of showing the first one's.
        LiftLog Later(HeartStats? heart) => Measured(200, 140) with { Heart = heart, HeartLine = heart is null ? null : Measured(200, 140).HeartLine };
        Check(HeartTrace.Joined([saved, Later(null)], [Ran(20)], latest: true) is null && HeartTrace.Joined([saved, Later(null)], [Ran(20)]) is not null, "a second workout without a heart rate");
        Check(HeartTrace.Joined([saved, Later(new(140, 149))], [], latest: true) is { Stats.Average: 140, Points.Count: 3 }, "a second workout with its own");
        Check(HeartTrace.Joined([Measured(9, 120), saved], [Ran(20)], latest: true)!.Points.SequenceEqual(joined.Points), "one workout and the run right after it");
        Check(HeartTrace.Joined([], [Ran(0)]) is null && HeartTrace.Joined([Measured(0, 110) with { HeartLine = null }], []) is null, "one average is no line");
        var averages = HeartTrace.Joined([Measured(0, 110) with { HeartLine = null }, Measured(9, 120) with { HeartLine = null }, Measured(18, 130)], [])!;
        Check(averages.Points.Take(3).SequenceEqual([new(0, 110), new(540, 120, true), new(1080, 130, true)]) && averages.Peak is { Bpm: 139 }, "exercises with only an average join by it, with dotted lines");
        Check(HeartTrace.Joined([Measured(0, 110) with { HeartLine = null }, Measured(9, 120) with { HeartLine = null }], []) is { Peak: null, Stats.Max: 129 }, "a highest value that is not on the line has no mark");

        // They are saved with the exercise and the run, survive a corrected set, and make up the day's numbers by how long each took.
        var start = DateTimeOffset.FromUnixTimeSeconds(1796000000);
        LiftLog Lift(string name, int minutes, int average, int max, int after) => new(start.AddMinutes(after), name,
            [new LoggedSet(60, 8, 2, false, 40, start.AddMinutes(after + minutes))], Heart: new(average, max));
        var bench = Lift("Bench press", 10, 120, 150, 0);
        Check(FitnessRecords.Lift(bench).ToEntry().ToLiftLog().Heart == bench.Heart
            && FitnessRecords.Lift(bench with { Heart = null }).ToEntry().ToLiftLog().Heart is null, "an exercise keeps its heart rate, or has none");
        var run = new CardioRun(start, "Hills", 1800, 250, 78, false, new(142, 171));
        Check(FitnessRecords.Cardio(run).ToEntry().ToCardioRun() == run, "a run keeps its heart rate");
        var day = WorkoutDays.Group([FitnessRecords.Lift(bench).ToEntry(), FitnessRecords.Lift(Lift("Squat", 30, 140, 168, 10)).ToEntry(),
            FitnessRecords.Lift(Lift("Deadlift", 5, 1, 1, 40) with { Heart = null }).ToEntry()]).Single();
        Check(day.Heart == new HeartStats(135, 168), $"the day counts each exercise by its time, got {day.Heart}");
        return checks;
    }
}
