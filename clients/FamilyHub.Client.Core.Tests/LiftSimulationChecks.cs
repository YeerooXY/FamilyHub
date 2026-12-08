using System.Globalization;
using System.Text;
using FamilyHub.Client.Core;

/// <summary>
/// Simulated lifters run the real plan refresh (LiftProgression.Refresh) and the real in-workout set logic (WorkoutSession)
/// twice a week. Each lifter has a true one-rep max that grows with hard sets toward a personal ceiling, varies by a few percent
/// from day to day, tires by one rep per set, fades after a break, and reports reps in reserve on the app's four buttons.
/// Set LIFT_SIMULATION_REPORT to a file path to write the session-by-session table.
/// </summary>
internal static class LiftSimulationChecks
{
    sealed record Lifter(string Name, double StartMax, double Ceiling, double GainPerSession, int BreakAfterWeek = 0, int BreakWeeks = 0, int Seed = 1, int IllFromWeek = 0);

    sealed record Session(int Week, DateTimeOffset When, double PlannedKg, string Sets, double TrueMax, double Estimate);

    public static int Run()
    {
        var checks = 0;
        StringBuilder? written = null;
        void Check(bool value, string message)
        {
            if (!value) { Save(written); throw new Exception("Lift simulation: " + message); }
            checks++;
        }
        var report = new StringBuilder("# Lift progression simulation\n\nBench press, two sessions a week, 4 sets of 8 with 2 reps in reserve planned. " +
            "Each row is one session: the planned first working weight, every working set (kg x reps @ button), the lifter's true max that day and the app's estimate afterwards.\n");
        written = report;

        // A beginner who keeps getting stronger: the weight should climb steadily, one step at a time.
        var novice = Simulate(new Lifter("Beginner, steady gains", 45, 90, 0.012), 12, report);
        Check(novice[^1].PlannedKg >= novice[0].PlannedKg + 7.5, $"a beginner gains at least 7.5 kg in 12 weeks ({novice[0].PlannedKg} to {novice[^1].PlannedKg})");
        Check(novice.Zip(novice.Skip(1)).All(pair => pair.Second.PlannedKg - pair.First.PlannedKg <= 2.5 + 1e-9), "the plan never jumps more than one step between sessions");
        Check(novice.All(session => session.PlannedKg <= session.TrueMax / (1 + 8 / 30.0) + 1e-9), "the planned weight always allows 8 reps");

        // Someone near their limit: the weight climbs to what 8 reps allow and holds there without overreaching.
        var plateau = Simulate(new Lifter("Close to the limit", 80, 84, 0.004, Seed: 7), 12, report);
        Check(plateau.Max(session => session.PlannedKg) <= 84 / (1 + 8 / 30.0) + 2.5 + 1e-9, "a stalled lifter is never planned more than one step above what 8 reps allows");
        Check(plateau.Zip(plateau.Skip(1)).All(pair => pair.Second.PlannedKg >= pair.First.PlannedKg - 2.5 - 1e-9), "a lifter who still makes the reps is never cut back");

        // Two weeks of illness (about 12 percent weaker): reps fall short twice, the weight backs off, then climbs again.
        var ill = Simulate(new Lifter("Ill for two weeks", 70, 95, 0.01, Seed: 5, IllFromWeek: 6), 12, report);
        Check(ill.Zip(ill.Skip(1)).Any(pair => pair.Second.PlannedKg <= pair.First.PlannedKg * 0.92), "two missed sessions in a row bring a back-off of about 10 percent");
        Check(ill[^1].PlannedKg > ill.Where(session => session.Week is >= 6 and <= 8).Min(session => session.PlannedKg), "after the back-off the weight climbs again");

        // A five-week break: the first session back is lighter and the climb resumes.
        var comeback = Simulate(new Lifter("Five-week break", 60, 100, 0.01, BreakAfterWeek: 5, BreakWeeks: 5, Seed: 3), 14, report);
        var lastBefore = comeback.Last(session => session.Week <= 5);
        var firstBack = comeback.First(session => session.Week > 5);
        Check(firstBack.PlannedKg < lastBefore.PlannedKg, $"after five weeks off the weight drops ({lastBefore.PlannedKg} to {firstBack.PlannedKg})");
        Check(comeback[^1].PlannedKg > firstBack.PlannedKg, "after the break the weight climbs again");

        // The question from the owner: 15x8 and 20x8 at 5+, 25x8 at 3-4, 27.5x8 at 1-2, then 30x4. The next sessions follow.
        var start = new DateTimeOffset(2026, 12, 7, 18, 0, 0, TimeSpan.Zero);
        var logged = new LiftLog(start, "Bench press", [
            new(15, 8, 5, true), new(20, 8, 5, true), new(25, 8, 3, false), new(27.5, 8, 1, false), new(30, 4, 0, false)]);
        var next = NextPlanned([logged], start.AddDays(3));
        Check(next == 27.5, $"after the owner's example the next session plans 27.5 kg x 8 (the top weight missed once, the 27.5 kg set hit), got {next}");
        report.Append(CultureInfo.InvariantCulture, $"\n## The owner's example\n\nLogged 15x8 @5+ and 20x8 @5+ (warm-ups), 25x8 @3-4, 27.5x8 @1-2, 30x4 @0. Next session: {next} kg x 8.\n");

        Save(report);
        return checks;
    }

    static void Save(StringBuilder? report)
    {
        if (report is not null && Environment.GetEnvironmentVariable("LIFT_SIMULATION_REPORT") is { Length: > 0 } path) File.WriteAllText(path, report.ToString());
    }

    static double NextPlanned(IReadOnlyList<LiftLog> logs, DateTimeOffset day)
    {
        var date = DateOnly.FromDateTime(day.LocalDateTime);
        var monday = PlanEngine.MondayOf(date);
        var index = date.DayNumber - monday.DayNumber;
        var days = Enumerable.Range(0, 7).Select(at => at == index
            ? new PlanDay(at, DayType.Hypertrophy, [new PlanItem("bench-press", 4, 8, 20, 120)])
            : new PlanDay(at, DayType.Rest, [])).ToList();
        var week = LiftProgression.Refresh(new PlanWeek(monday, days), index, logs, null, day);
        return week.Days[index].Items[0].Kg;
    }

    static List<Session> Simulate(Lifter lifter, int weeks, StringBuilder report)
    {
        var random = new Random(lifter.Seed);
        var trueMax = lifter.StartMax;
        var logs = new List<LiftLog>();
        var sessions = new List<Session>();
        var first = new DateTimeOffset(2026, 9, 7, 18, 0, 0, TimeSpan.Zero);
        // The first session starts from a cautious estimate, as the setup questions give.
        var planned = new LiftEngine().WeightFor(lifter.StartMax * 0.9, 8, 2);
        report.Append(CultureInfo.InvariantCulture, $"\n## {lifter.Name}\n\nTrue max at the start {lifter.StartMax} kg, ceiling {lifter.Ceiling} kg.\n\n| Week | Planned | Sets | True max | Estimate |\n|---|---|---|---|---|\n");
        for (var week = 1; week <= weeks; week++)
        {
            var onBreak = lifter.BreakWeeks > 0 && week > lifter.BreakAfterWeek && week <= lifter.BreakAfterWeek + lifter.BreakWeeks;
            foreach (var dayOffset in new[] { 0, 3 })
            {
                var when = first.AddDays((week - 1) * 7 + dayOffset);
                if (onBreak) { trueMax *= 0.9975 * 0.9975 * 0.9975; continue; } // About 1 percent a week lost while away.
                if (logs.Count > 0) planned = NextPlanned(logs, when);
                var sick = lifter.IllFromWeek > 0 && week >= lifter.IllFromWeek && week < lifter.IllFromWeek + 2 ? 0.88 : 1;
                var today = trueMax * sick * (1 + (random.NextDouble() - 0.5) * 0.06);
                var workout = new WorkoutSession("Bench press", planned, logs.Count == 0 ? null : LiftProgression.Estimate(logs, when), when,
                    new LiftEngine(TargetReps: 8, MaxSets: 4));
                while (workout.IsWarmup) workout.SkipWarmup();
                var setNumber = 0;
                while (!workout.IsFinished && workout.Target is { } target)
                {
                    var toFailure = (int)Math.Floor(30 * (today / target.WeightKg - 1)) - setNumber;
                    var reps = Math.Clamp(Math.Min(target.Reps, toFailure), 0, 30);
                    var left = Math.Max(0, toFailure - reps);
                    workout.Log(target.WeightKg, reps, WorkoutMoments.RirChoice(left), at: when.AddMinutes(setNumber * 3));
                    setNumber++;
                    if (setNumber >= 4 && !workout.IsFinished) workout.Finish();
                }
                var log = workout.Result();
                logs.Add(log);
                if (log.Working.Count(set => set.Reps >= 8 && set.Kg >= trueMax * 0.65) >= 2) trueMax += (lifter.Ceiling - trueMax) * lifter.GainPerSession * 4;
                var sets = string.Join(", ", log.Working.Select(set => $"{set.Kg.ToString("0.#", CultureInfo.InvariantCulture)}x{set.Reps} @{Button(set.Rir)}"));
                var estimate = LiftProgression.Estimate(logs, when) ?? 0;
                sessions.Add(new(week, when, planned, sets, Math.Round(today, 1), Math.Round(estimate, 1)));
                report.Append(CultureInfo.InvariantCulture, $"| {week} | {planned:0.#} kg | {sets} | {today:0.#} kg | {estimate:0.#} kg |\n");
            }
            if (onBreak) report.Append(CultureInfo.InvariantCulture, $"| {week} | break | | {trueMax:0.#} kg | |\n");
        }
        return sessions;
    }

    static string Button(int rir) => rir switch { 0 => "0", 1 => "1-2", 3 => "3-4", _ => "5+" };
}
