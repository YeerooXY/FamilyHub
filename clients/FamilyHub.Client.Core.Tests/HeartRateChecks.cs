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
        return checks;
    }
}
