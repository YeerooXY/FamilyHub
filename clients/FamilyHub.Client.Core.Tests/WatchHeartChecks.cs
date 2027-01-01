using FamilyHub.Client.Core;

// Heart rates a watch measured, added to workouts after its app has put them into the phone's health store.
internal static class WatchHeartChecks
{
    sealed class FakeStore : IHealthStore
    {
        public readonly List<HealthReading> Readings = [];
        public readonly List<(DateTimeOffset From, DateTimeOffset To)> Asked = [];
        public bool Allowed => true;
        public Task<HealthAnswer> AskAsync() => Task.FromResult(HealthAnswer.Allowed);
        public void OpenSettings() { }
        public Task<IReadOnlyList<HealthReading>> HeartAsync(DateTimeOffset from, DateTimeOffset to, CancellationToken cancel = default)
        {
            Asked.Add((from, to));
            return Task.FromResult<IReadOnlyList<HealthReading>>(Readings.Where(reading => reading.At >= from && reading.At <= to).ToList());
        }
    }

    const string Garmin = "com.garmin.android.apps.connectmobile", Copy = "com.example.copy";

    public static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); checks++; }
        var now = DateTimeOffset.FromUnixTimeSeconds(1798740000);
        var start = now.AddHours(-3);
        DateTimeOffset Minute(double minute) => start.AddMinutes(minute);

        // One workout: three exercises of 10, 8 and 1 minutes with a rest between them, and a run of 20 minutes right after.
        FitnessEntry Lift(string name, double from, double to, HeartStats? heart = null, IReadOnlyList<HeartPoint>? line = null) => FitnessRecords.Lift(new(Minute(from), name,
            [new LoggedSet(60, 8, 2, false, 40, Minute(from + 0.5)), new LoggedSet(60, 8, 2, false, 40, Minute(to))], "Felt good", Day: "push", Heart: heart, HeartLine: line)).ToEntry();
        FitnessEntry Ran(double from, int seconds) => FitnessRecords.Cardio(new(Minute(from), "Hills", seconds, 210, 80, false)).ToEntry();
        FitnessEntry bench = Lift("Bench press", 0, 10), row = Lift("Barbell row", 12, 20), plank = Lift("Plank", 22, 23), run = Ran(25, 1200);
        FitnessEntry[] workout = [run, plank, row, bench];
        int Beat(double minute) => 110 + (int)(minute * 1.5) + (minute is > 5 and < 5.1 ? 40 : 0);
        void Measure(FakeStore store, string app, double from, double to, double everySeconds, int extra = 0)
        {
            for (var at = from * 60; at <= to * 60; at += everySeconds) store.Readings.Add(new(start.AddSeconds(at), Beat(at / 60) + extra, app));
        }
        List<WatchHeart.Workout> Look(FakeStore store, IEnumerable<FitnessEntry> entries, DateTimeOffset at) => WatchHeart.FindAsync(store, entries, at).ToBlockingEnumerable().ToList();
        var (added, missing) = (0, 0);
        IReadOnlyList<PendingFitness> Find(FakeStore store, IEnumerable<FitnessEntry> entries, DateTimeOffset? at = null)
        {
            var all = entries.ToList();
            var workouts = Look(store, all, at ?? now);
            (added, missing) = (workouts.Count(workout => workout.New), workouts.Count(workout => workout.Missing));
            return workouts.SelectMany(workout => workout.Found).Select(item => WatchHeart.With(all.Single(entry => entry.Id == item.Key), item.Value)!).ToList();
        }
        LiftLog Log(IEnumerable<PendingFitness> found, FitnessEntry entry) => found.Single(item => item.Id == entry.Id).ToEntry().ToLiftLog();

        // A watch that recorded the workout every second: the exercises and the run get their numbers and their line under their own ids, and keep the rest.
        var store = new FakeStore();
        Measure(store, Garmin, -5, 60, 1);
        var found = Find(store, workout);
        Check(found.Select(item => item.Id).ToHashSet().SetEquals([bench.Id, row.Id, run.Id]), $"two exercises and the run, got {found.Count}");
        Check(store.Asked is [var asked] && asked.From == Minute(0) && asked.To == Minute(45) && (added, missing) == (1, 0), "one question for the whole workout");
        var pressed = Log(found, bench);
        Check(pressed.Heart is { Average: 117 or 118, Max: 157 } && pressed.HeartLine is { Count: 40 } && pressed.HeartLine.All(point => !point.Break), $"the exercise's own ten minutes, got {pressed.Heart}, {pressed.HeartLine?.Count} points");
        Check(pressed is { Note: "Felt good", Day: "push", Sets.Count: 2 } && found.Single(item => item.Id == bench.Id).At == bench.At && pressed.When == bench.When, "the exercise keeps everything else");
        var hills = found.Single(item => item.Id == run.Id).ToEntry().ToCardioRun();
        Check(hills is { Heart: { Average: 162, Max: 177 }, Seconds: 1200, Kcal: 210 } && hills.HeartLine is { Count: <= HeartTrace.MaxPoints and > 100 }, $"the run, got {hills.Heart}, {hills.HeartLine?.Count}");

        // Saving what was found ends it: the next look finds nothing more.
        FitnessEntry[] Saved(IEnumerable<FitnessEntry> entries, IReadOnlyList<PendingFitness> items) => [.. entries.Select(entry => items.FirstOrDefault(item => item.Id == entry.Id)?.ToEntry() ?? entry)];
        var saved = Saved(workout, found);
        Check(Find(store, saved).Count == 0 && (added, missing) == (0, 0), "nothing is saved twice");

        // A watch that keeps one reading every two minutes: enough for an exercise of ten minutes, and its line has no holes.
        store = new FakeStore();
        Measure(store, Garmin, 1, 60, 120);
        found = Find(store, workout);
        var coarse = Log(found, bench);
        Check(coarse is { Heart.Average: > 110 and < 125, HeartLine: { Count: 5 } few } && few.All(point => !point.Break), $"five readings in ten minutes, got {coarse.HeartLine?.Count}");
        Check(found.Count == 3 && HeartTrace.Joined([coarse, Log(found, row)], []) is { } lifted && lifted.Points.All(point => !point.Break), "the exercises join to one line");
        Check(HeartTrace.Joined([coarse, Log(found, row)], [found.Single(item => item.Id == run.Id).ToEntry().ToCardioRun()]) is { } day && day.Points.Count(point => point.Break) == 1, "dotted only over the plank, which has no reading of its own");
        Check(HeartTrace.From([.. store.Readings.Where(reading => reading.At < Minute(10) || reading.At > Minute(30)).Select(reading => (reading.At, reading.Bpm))], Minute(0), Minute(60), least: 3)!
            .Points.Count(point => point.Break) == 1, "twenty minutes without a reading are a hole there too");

        // The full recording comes an hour later and takes the place of the coarse line; two days later nothing is looked up any more.
        saved = Saved(workout, found);
        Measure(store, Garmin, -5, 60, 1);
        found = Find(store, saved);
        Check(found.Count == 3 && added == 0 && Log(found, bench).HeartLine is { Count: 40 }, $"the finer line replaces the coarse one, got {found.Count}");
        store.Asked.Clear();
        Check(Find(store, saved, now.AddDays(3)).Count == 0 && store.Asked.Count == 0, "a saved heart rate is left alone after two days");
        Check(Find(store, workout, now.AddDays(20)).Count == 3 && Find(store, workout, now.AddDays(31)).Count == 0, "a missing one is looked up for 30 days");

        // Only half of the workout had been sent: the exercise cut in the middle grows when the rest comes.
        store = new FakeStore();
        Measure(store, Garmin, -5, 5, 1);
        found = Find(store, workout);
        Check(found.Count == 1 && Log(found, bench).HeartLine![^1].Second is > 280 and <= 300, "what is there so far");
        saved = Saved(workout, found);
        Measure(store, Garmin, 5, 60, 1);
        Check(Log(Find(store, saved), bench).HeartLine![^1].Second is > 580 and <= 600, "and the whole exercise later");

        // A strap's own line stays; one with a hole takes the watch's.
        var beats = Enumerable.Range(0, 601).Select(second => (Minute(0).AddSeconds(second), 100)).ToList();
        HeartTrace Strap(Func<int, bool> on) => HeartTrace.From(beats.Where((_, second) => on(second)).ToList(), Minute(0), Minute(10), HeartTrace.ExercisePoints)!;
        FitnessEntry Measured(HeartTrace trace) => Lift("Bench press", 0, 10, trace.Stats, trace.Points);
        Check(Find(store, [Measured(Strap(_ => true))]).Count == 0, "a strap goes first");
        Check(Find(store, [Measured(Strap(second => second is < 200 or > 400))]) is [var filled] && filled.ToEntry().ToLiftLog().Heart!.Max == 157, "a hole of three minutes takes the watch's line");
        var sparse = new FakeStore();
        Measure(sparse, Garmin, 1, 60, 120);
        Check(Find(sparse, [Measured(Strap(second => second is < 200 or > 400))]).Count == 0, "but not a coarser one");

        // Two apps with the same heart: the one that knows more counts, and they are never mixed.
        store = new FakeStore();
        Measure(store, Copy, 0, 60, 30, extra: 30);
        Measure(store, Garmin, 0, 60, 1);
        Check(Log(Find(store, workout), bench).Heart is { Max: 157 }, "the app with more readings");

        // Readings of a sensor off the skin do not count; an exercise needs three real ones.
        store = new FakeStore();
        foreach (var (minute, bpm) in new[] { (1, 0), (2, 120), (3, 251), (5, 130), (7, 12) }) store.Readings.Add(new(Minute(minute), bpm, Garmin));
        Check(Find(store, workout).Count == 0 && (added, missing) == (0, 1), "two real readings are too few, so the workout still misses its heart rate");
        store.Readings.Add(new(Minute(9), 140, Garmin));
        Check(Log(Find(store, workout), bench).Heart == new HeartStats(130, 140), "three are enough");

        // Sets typed in at home within a minute, an imported log without times, and what has not ended yet are not looked up.
        store = new FakeStore();
        Measure(store, Garmin, -60, 60, 1);
        var typed = Lift("Bench press", 0, 1.5);
        var imported = FitnessRecords.Lift(new(Minute(0), "Bench press", [new LoggedSet(60, 8, 2, false)])).ToEntry();
        var weighed = PendingFitness.WeighIn(80, Minute(0)).ToEntry();
        var broken = new FitnessEntry("b", "cardio", Minute(0).ToUnixTimeSeconds(), System.Text.Json.JsonDocument.Parse("{\"name\":\"x\"}").RootElement);
        Check(Find(store, [typed, imported, weighed, broken]).Count == 0 && store.Asked.Count == 0 && missing == 0, "nothing to look up");
        Check(WatchHeart.With(weighed, Strap(_ => true)) is null && WatchHeart.With(broken, Strap(_ => true)) is null, "other entries take no heart rate");

        // A set corrected while the readings were looked up keeps its correction.
        var fixedLater = FitnessRecords.Lift(bench.ToLiftLog() with { Sets = [new LoggedSet(62.5, 7, 1, false, 40, Minute(10))] }, bench.Id).ToEntry();
        var late = WatchHeart.With(fixedLater, Look(store, workout, now).Single().Found[bench.Id])!.ToEntry().ToLiftLog();
        Check(late is { Sets: [{ Kg: 62.5, Reps: 7 }], Heart.Max: 157 }, "the entry as it is now gets the heart rate");
        Check(Find(store, workout, Minute(15)).Select(item => item.Id).SequenceEqual([bench.Id]), "only what is over");

        // Two workouts on one day are two questions, the later one first. The first answer is there before the second question.
        store.Asked.Clear();
        FitnessEntry squat = Lift("Squat", 60, 70), deadlift = Lift("Deadlift", 95, 105);
        using (var looks = WatchHeart.FindAsync(store, [bench, squat, deadlift], now).ToBlockingEnumerable().GetEnumerator())
            Check(looks.MoveNext() && store.Asked is [var first] && first == (Minute(60), Minute(105)) && looks.MoveNext() && store.Asked is [_, var second] && second == (Minute(0), Minute(10)) && !looks.MoveNext(), $"one question for each workout, got {store.Asked.Count}");
        return checks;
    }
}
