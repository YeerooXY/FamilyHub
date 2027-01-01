using System.Runtime.Versioning;
using Android.Content;
using Android.Content.PM;
using Android.Health.Connect;
using Android.Health.Connect.DataTypes;
using Android.OS;
using FamilyHub.Client.Core;
using Java.Time;

namespace FamilyHub.App;

/// <summary>
/// Heart rates from Health Connect, a part of Android since version 14. Garmin Connect, Samsung Health and other watch apps share
/// theirs there. FamilyHub only reads, only while it is open, and only the times of workouts.
/// </summary>
[SupportedOSPlatform("android34.0")]
internal sealed class HealthConnect(HealthConnectManager manager) : IHealthStore
{
    // Health Connect finds a record by its start, and a watch app may put a whole day into one record.
    private static readonly TimeSpan LongestRecord = TimeSpan.FromDays(1), Patience = TimeSpan.FromSeconds(30);
    private static Context Context => Android.App.Application.Context;

    /// <summary>The store of this device; a TV has none.</summary>
    public static IHealthStore? Find() =>
        Context.GetSystemService(Java.Lang.Class.FromType(typeof(HealthConnectManager))) is HealthConnectManager manager ? new HealthConnect(manager) : null;

    public bool Allowed => Context.CheckSelfPermission(HealthPermissions.ReadHeartRate) == Permission.Granted;

    public async Task<HealthAnswer> AskAsync()
    {
        if (Allowed) return HealthAnswer.Allowed;
        // Android's page covers the whole app. After two refusals none comes up any more, and the answer is no at once.
        var (window, asked, last) = (Microsoft.Maui.Controls.Application.Current!.Windows[0], false, Permissions.ShouldShowRationale<ReadHeartRate>());
        void Covered(object? sender, EventArgs args) => asked = true;
        window.Stopped += Covered;
        try { if (await Permissions.RequestAsync<ReadHeartRate>() == PermissionStatus.Granted) return HealthAnswer.Allowed; }
        finally { window.Stopped -= Covered; }
        return asked && !(last && !Permissions.ShouldShowRationale<ReadHeartRate>()) ? HealthAnswer.Refused : HealthAnswer.NotAsked;
    }

    // Android keeps the page with FamilyHub's own switch for its settings app, so this is Health Connect's first page, also when it was left open elsewhere.
    public void OpenSettings() => Context.StartActivity(new Intent("android.health.connect.action.HEALTH_HOME_SETTINGS").AddFlags(ActivityFlags.NewTask | ActivityFlags.ClearTask));

    private sealed class ReadHeartRate : Permissions.BasePlatformPermission
    {
        public override (string androidPermission, bool isRuntime)[] RequiredPermissions => [(HealthPermissions.ReadHeartRate, true)];
    }

    public async Task<IReadOnlyList<HealthReading>> HeartAsync(DateTimeOffset from, DateTimeOffset to, CancellationToken cancel = default)
    {
        var readings = new List<HealthReading>();
        long? page = null;
        do
        {
            using var answer = await ReadAsync(from - LongestRecord, to, page).WaitAsync(Patience, cancel).ConfigureAwait(false);
            foreach (var record in answer.Records.OfType<HeartRateRecord>())
                using (record) Add(readings, record, from.ToUnixTimeMilliseconds(), to.ToUnixTimeMilliseconds());
            page = answer.NextPageToken;
        }
        while (page != -1);
        return readings;
    }

    // Every Java object is let go at once: a phone keeps about fifty thousand of them, and a day has more readings than that.
    private static void Add(List<HealthReading> readings, HeartRateRecord record, long from, long to)
    {
        using (var end = record.EndTime) if (end.ToEpochMilli() < from) return;
        var app = record.Metadata.DataOrigin.PackageName ?? "";
        foreach (var sample in record.Samples)
            using (sample)
            using (var time = sample.Time)
                if (time.ToEpochMilli() is var at && at >= from && at <= to)
                    readings.Add(new(DateTimeOffset.FromUnixTimeMilliseconds(at), (int)sample.BeatsPerMinute, app));
    }

    private Task<ReadRecordsResponse> ReadAsync(DateTimeOffset from, DateTimeOffset to, long? page)
    {
        var range = new TimeInstantRangeFilter.Builder().SetStartTime(Instant.OfEpochMilli(from.ToUnixTimeMilliseconds()))
            .SetEndTime(Instant.OfEpochMilli(to.ToUnixTimeMilliseconds())).Build();
        var request = new ReadRecordsRequestUsingFilters.Builder(Java.Lang.Class.FromType(typeof(HeartRateRecord))).SetTimeRangeFilter(range);
        if (page is { } next) request.SetPageToken(next);
        var receiver = new Receiver();
        manager.ReadRecords(request.Build(), Context.MainExecutor!, receiver);
        return receiver.Done;
    }

    private sealed class Receiver : Java.Lang.Object, IOutcomeReceiver
    {
        private readonly TaskCompletionSource<ReadRecordsResponse> done = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public Task<ReadRecordsResponse> Done => done.Task;
        public void OnResult(Java.Lang.Object? result) => done.TrySetResult((ReadRecordsResponse)result!);
        public void OnError(Java.Lang.Object? error) => done.TrySetException(new InvalidOperationException("Health Connect could not be read: " + error));
    }
}
