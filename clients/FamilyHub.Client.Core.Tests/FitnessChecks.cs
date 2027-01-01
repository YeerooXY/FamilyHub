using FamilyHub.Client.Core;

internal static class FitnessChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }
        string Hex(byte[] bytes) => Convert.ToHexString(bytes);
        var speeds = SpeedRange.Default;

        // Commands verified on a YK-ET1801B: always three bytes, units of 0.01 km/h, low byte first.
        Check(Hex(Ftms.SetSpeed(3.0, speeds)) == "022C01", "3.0 km/h encodes as 02 2C 01");
        Check(Hex(Ftms.SetSpeed(3.1, speeds)) == "023601", "3.1 km/h encodes as 02 36 01");
        Check(Hex(Ftms.SetSpeed(8.5, speeds)) == "025203", "8.5 km/h encodes as 02 52 03");
        Check(Hex(Ftms.SetSpeed(25, speeds)) == "02D007", "Speed above the maximum is limited to 20.0 km/h");
        Check(Hex(Ftms.SetSpeed(0.2, speeds)) == "025000", "Speed below the minimum is raised to 0.8 km/h");
        Check(Hex(Ftms.SetSpeed(3.04, speeds)) == "022C01", "Speed snaps to the treadmill step");
        Check(Ftms.SetSpeed(5, speeds).Length == 3, "A speed command never loses its second data byte");
        Check(Hex(Ftms.RequestControl()) == "00" && Hex(Ftms.Start()) == "07" && Hex(Ftms.Stop()) == "0801", "Control, start and stop opcodes");
        Check(Hex(Ftms.SetIncline(4, InclineRange.Default)) == "032800", "4 percent incline encodes as 03 28 00");
        Check(Hex(Ftms.SetIncline(40, InclineRange.Default)) == "039600", "Incline above the maximum is limited to 15 percent");

        Check(Ftms.TryParseResponse([0x80, 0x00, 0x01], out var command, out var result) && command == 0 && result == FtmsResult.Success,
            "Success indication is recognised");
        Check(Ftms.TryParseResponse([0x80, 0x02, 0x03], out command, out result) && command == 2 && result == FtmsResult.InvalidParameter,
            "Invalid parameter indication is recognised");
        Check(!Ftms.TryParseResponse([0x01, 0x02, 0x03], out _, out _) && !Ftms.TryParseResponse([0x80], out _, out _), "Other data is not a response");

        // Ranges as read from the treadmill: speed 0.8 to 20.0 step 0.1, incline 0 to 15 step 1.
        Check(Ftms.TryParseSpeedRange([0x50, 0x00, 0xD0, 0x07, 0x0A, 0x00], out var speedRange) && speedRange == new SpeedRange(0.8, 20.0, 0.1),
            "Supported speed range is decoded");
        Check(Ftms.TryParseInclineRange([0x00, 0x00, 0x96, 0x00, 0x0A, 0x00], out var inclineRange) && inclineRange == new InclineRange(0, 15, 1),
            "Supported incline range is decoded");
        Check(!Ftms.TryParseSpeedRange([0x50, 0x00], out _), "A short speed range is rejected");

        // Treadmill Data: flags say which fields follow. Speed 3.2 km/h, 1234 m, 2 percent, 15 min.
        byte[] data = [0x0C, 0x04, 0x40, 0x01, 0xD2, 0x04, 0x00, 0x14, 0x00, 0x00, 0x00, 0x84, 0x03];
        Check(Ftms.TryParseTreadmillData(data, out var reading) && reading.SpeedKmh == 3.2 && reading.DistanceMeters == 1234
            && reading.InclinePercent == 2.0 && reading.ElapsedSeconds == 900, "Treadmill data is decoded in flag order");
        Check(Ftms.TryParseTreadmillData([0x00, 0x00, 0x40, 0x01], out reading) && reading.SpeedKmh == 3.2 && reading.DistanceMeters is null,
            "Fields the treadmill omits stay empty");
        Check(!Ftms.TryParseTreadmillData([0x04, 0x00, 0x40, 0x01], out _), "A truncated notification is rejected");

        // Beep test: 8.0 km/h plus 0.5 per level, 17.5 km/h at level 20; a 20 m shuttle at 8.0 km/h takes 9 s.
        var plan = new BeepTestPlan();
        Check(plan.SpeedKmh(1) == 8.0 && plan.SpeedKmh(7) == 11.0 && plan.SpeedKmh(20) == 17.5, "Level speeds rise by 0.5 km/h to 17.5 at level 20");
        Check(Math.Abs(plan.ShuttleSeconds(1) - 9) < 0.001 && plan.ShuttlesInLevel(1) == 7, "Level 1 has seven 9 second shuttles");
        var start = plan.At(0)!;
        Check(start.Level == 1 && start.ShuttleInLevel == 1 && start.SpeedKmh == 8.0, "The test starts at level 1, shuttle 1");
        var later = plan.At(plan.ShuttleSeconds(1) * 7 + 0.1)!;
        Check(later.Level == 2 && later.ShuttleInLevel == 1 && later.SpeedKmh == 8.5, "Level 2 begins after seven shuttles");
        Check(plan.At(100000) is null, "The plan ends at the ceiling level");

        // A stop is saved with the level and shuttle reached, and the capped plan never passes its ceiling.
        var stopped = (plan with { CeilingLevel = 6 }).Result(plan.ShuttleSeconds(1) * 7 + plan.ShuttleSeconds(2) * 3 + 0.2, BeepStop.Runner, new DateTimeOffset(2026, 12, 4, 20, 0, 0, TimeSpan.Zero), "alex");
        Check(stopped is { Level: 2, ShuttleInLevel: 3, StoppedBy: BeepStop.Runner, CeilingLevel: 6 }
            && stopped.TotalShuttles == plan.ShuttlesInLevel(1) + 3 && stopped.Label == "2.3", "A stop records level and completed shuttles");
        var capped = (plan with { CeilingLevel = 6 }).Result(100000, BeepStop.Runner, DateTimeOffset.UnixEpoch, "alex");
        Check(capped.StoppedBy == BeepStop.Ceiling && capped.Level == 6 && capped.LastSpeedKmh == 10.5, "Reaching the ceiling ends the attempt and records it");
        // First attempts are gentle: 0.1 km/h per level, 22 levels, never above 10.1 km/h.
        var gentle = BeepTestPlan.Gentle;
        Check(gentle.SpeedKmh(1) == 8.0 && gentle.SpeedKmh(2) == 8.1 && gentle.SpeedKmh(22) == 10.1, "The gentle plan rises 0.1 km/h per level to 10.1");
        Check(gentle.At(Enumerable.Range(1, 22).Sum(l => gentle.ShuttleSeconds(l) * gentle.ShuttlesInLevel(l)) - 0.1) is { Level: 22 } && gentle.At(100000) is null && gentle.At(0)!.SpeedKmh == 8.0, "The gentle plan ends after its 22nd level");
        var gentleEnd = gentle.Result(100000, BeepStop.Runner, DateTimeOffset.UnixEpoch, "alex");
        Check(gentleEnd.StoppedBy == BeepStop.Ceiling && gentleEnd.Level == 22 && gentleEnd.LastSpeedKmh == 10.1 && BeepTestPlan.Full.SpeedKmh(20) == 17.5, "Full plan keeps the 17.5 km/h top and gentle never passes 10.1");

        // Reactive weights: the owner's flat dumbbell press example (27.5 x 8 with 0 reps in reserve).
        var lift = new LiftEngine();
        Check(Math.Abs(LiftEngine.EstimatedMax(new(27.5, 8, 0)) - 34.833) < 0.01, "Epley estimate for 27.5 x 8 to failure");
        Check(lift.Next(new(27.5, 8, 0)) == new SetTarget(25, 8, 2), "A hard set (0 in reserve) lowers the next weight to 25 x 8");
        Check(lift.Next(new(27.5, 8, 3)).WeightKg == 27.5 && lift.Next(new(27.5, 8, 5)).WeightKg == 30, "More in reserve keeps or raises the weight");
        Check(lift.Next(new(27.5, 8, 3)) == new SetTarget(27.5, 9, 2) && lift.Next(new(27.5, 8, 1)).Reps == 8,
            "3–4 left keeps the weight and asks one more rep; 1–2 left keeps the reps");
        Check(new LiftEngine(TargetReps: 6, Weights: [20, 22.5, 25, 27.5]).Next(new(22.5, 6, 3)) is { WeightKg: 22.5, Reps: 7 }
            && new LiftEngine(TargetReps: 6).Next(new(22.5, 10, 3)).Reps == 6,
            "22.5 kg x 6 with 3–4 left asks for 7; a set with reps to spare that moves up keeps the planned reps");
        Check(lift.Next(new(27.5, 5, 0)).WeightKg == 25 && lift.Next(new(27.5, 3, 0)).WeightKg == 22.5, "Missing reps lowers the weight further");
        Check(lift.First(35).WeightKg == 27.5, "A first set comes from the estimated max of earlier sessions");
        Check(Math.Abs(LiftEngine.Blend(new(27.5, 8, 0), 40) - (0.7 * 34.833 + 12)) < 0.01, "An earlier estimate counts for 30 percent");
        Check(lift.Warmups(27.5).Select(w => w.WeightKg).SequenceEqual([15, 20, 25]) && lift.Warmups(2.5).Count == 0, "Warmups ramp 15, 20, 25 for 27.5 and never reach the working weight");
        Check(!lift.ShouldStop([new(27.5, 8, 2), new(27.5, 7, 1)]) && lift.ShouldStop([new(27.5, 8, 2), new(27.5, 6, 0)]), "Sets stop when reps fall by two at the same weight");
        Check(lift.ShouldStop([new(25, 8, 2), new(25, 8, 2), new(25, 8, 2), new(25, 8, 2), new(25, 8, 2)]) && !lift.ShouldStop([new(25, 8, 2)]), "Sets stop at the planned maximum");
        Check(lift.ShouldStop([new(30, 8, 1), new(22.5, 8, 2)]), "Sets stop when the estimate falls over 5 percent");

        // Ladder: 24 rungs from the gentle plan to the treadmill's 20 km/h.
        Check(NetfitLadder.Plan(1) == BeepTestPlan.Gentle && NetfitLadder.PeakKmh(1) == 10.1, "Rung 1 is the gentle plan");
        Check(NetfitLadder.Plan(21).StepKmh == 0.5 && NetfitLadder.Plan(21).SpeedKmh(20) == 17.5, "Rung 21 contains the full NETFIT: 17.5 km/h at level 20");
        Check(NetfitLadder.PeakKmh(24) == 20.0 && NetfitLadder.Plan(24).CeilingLevel == 25, "The top rung ends at the treadmill maximum of 20 km/h");
        Check(Enumerable.Range(2, NetfitLadder.Rungs - 1).All(r => NetfitLadder.PeakKmh(r) > NetfitLadder.PeakKmh(r - 1)), "Every rung is harder than the one below");
        var rung = new LadderProgress(5);
        var plan5 = NetfitLadder.Plan(5);
        BeepAttempt Attempt(BeepStop why, int level) => new(DateTimeOffset.UnixEpoch, "alex", level, 0, 0, 0, why, 0, 8, 0.1, plan5.CeilingLevel);
        Check(NetfitLadder.After(rung, Attempt(BeepStop.Ceiling, 22)) == new LadderProgress(6, 0), "Finishing a rung moves up one");
        Check(NetfitLadder.After(rung, Attempt(BeepStop.Runner, 15)) == new LadderProgress(5, 0), "Stopping late keeps the rung");
        var once = NetfitLadder.After(rung, Attempt(BeepStop.Runner, 4));
        Check(once == new LadderProgress(5, 1) && NetfitLadder.After(once, Attempt(BeepStop.Runner, 5)) == new LadderProgress(4, 0), "A second early stop in a row moves down one");
        Check(NetfitLadder.After(once, Attempt(BeepStop.Runner, 18)) == new LadderProgress(5, 0) && NetfitLadder.After(new LadderProgress(1, 1), Attempt(BeepStop.Runner, 2)).Rung == 1, "A good attempt clears early stops and rung 1 is the floor");


        BeepAttempt Ladder(int rungNow, BeepStop why, int level) { var p = NetfitLadder.Plan(rungNow); return new(DateTimeOffset.UnixEpoch, "alex", level, 0, 0, 0, why, 0, 8, p.StepKmh, p.CeilingLevel); }
        Check(NetfitLadder.Fold([]) == new LadderProgress() && NetfitLadder.Fold([Ladder(1, BeepStop.Ceiling, 22), Ladder(2, BeepStop.Ceiling, 22), Ladder(3, BeepStop.Runner, 3), Ladder(3, BeepStop.Runner, 4)]) == new LadderProgress(2, 0), "The ladder folds a history: two finishes up, two early stops down one");

        // Cardio programs and calories.
        var walkRunWalk = new CardioProgram("Dad", [new(300, 5), new(600, 9), new(300, 5)]);
        Check(walkRunWalk.TotalSeconds == 1200 && walkRunWalk.At(0)!.Value.Index == 0 && walkRunWalk.At(300)!.Value.Index == 1 && walkRunWalk.At(899.5)!.Value.SecondsLeft == 1 && walkRunWalk.At(1200) is null, "A program reports its block and time left");
        Check(Math.Abs(CardioProgram.Met(5, 0) - 3.38) < 0.01 && Math.Abs(CardioProgram.Met(9, 0) - 9.57) < 0.01 && Math.Abs(CardioProgram.Met(5, 5) - 5.52) < 0.01, "Walking and running MET values");
        var hour = new CardioProgram("hour", [new(3600, 5)]);
        Check(Math.Abs(hour.Kilocalories(70) - 236.7) < 0.2 && Math.Abs(walkRunWalk.Kilocalories(70) - walkRunWalk.Kilocalories(70, 1200)) < 0.001 && walkRunWalk.Kilocalories(70, 300) < walkRunWalk.Kilocalories(70, 900), "Calories scale with weight and elapsed time");

        // Results are kept on the phone until the server has them.
        var outboxPath = Path.Combine(Path.GetTempPath(), "fh-outbox-" + Guid.NewGuid().ToString("N") + ".json");
        var outbox = new FitnessOutbox(outboxPath);
        var attempt = BeepTestPlan.Gentle.Result(430, BeepStop.Runner, DateTimeOffset.FromUnixTimeSeconds(1796000000), "alex");
        var first = PendingFitness.Beep(attempt, 1, new string('a', 32));
        outbox.Add(first); outbox.Add(first); outbox.Add(PendingFitness.WeighIn(78.4, DateTimeOffset.FromUnixTimeSeconds(1796100000), new string('b', 32)));
        Check(outbox.Pending().Count == 2 && new FitnessOutbox(outboxPath).Pending().Count == 2, "Results survive a restart and the same id is kept once");
        using (var held = new FileStream(outboxPath, FileMode.Open, FileAccess.Read, FileShare.None))
        {
            // A virus scanner looks at the file just as a workout ends.
            var release = Task.Run(async () => { await Task.Delay(60); held.Dispose(); });
            outbox.Add(outbox.Pending()[^1]);
            release.Wait();
        }
        Check(outbox.Pending().Count == 2, "A held file lost a result");
        Check(first.DataJson.Contains("\"level\":" + attempt.Level) && first.DataJson.Contains("\"stopped_by\":\"Runner\"") && first.DataJson.Contains("\"rung\":1"), "A beep result carries level, shuttle and why it ended");
        var sentIds = new List<string>();
        var failSecond = true;
        var sentNow = outbox.FlushAsync(entry => { if (entry.Kind == "weighin" && failSecond) throw new HttpRequestException("offline"); sentIds.Add(entry.Id); return Task.CompletedTask; }).GetAwaiter().GetResult();
        Check(sentNow == 1 && outbox.Pending().Count == 1 && outbox.Pending()[0].Kind == "weighin", "A failed send keeps the result for later");
        failSecond = false;
        Check(outbox.FlushAsync(entry => { sentIds.Add(entry.Id); return Task.CompletedTask; }).GetAwaiter().GetResult() == 1 && outbox.Pending().Count == 0, "A later send empties the outbox");
        File.Delete(outboxPath);
        return checks;
    }
}
