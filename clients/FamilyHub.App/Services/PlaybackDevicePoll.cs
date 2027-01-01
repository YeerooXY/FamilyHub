using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

// UI-thread subscriptions. A closed picker, inactive window or local player needs no device requests.
public sealed class PlaybackDevicePoll
{
    private const int Pause = 4000;
    // A device answers a press within a second: its new state is looked up twice a second for a moment.
    private const int QuickPause = 500, QuickFor = 4000;
    private readonly MusicSession session;
    private readonly RemoteControls controls;
    private readonly HashSet<Action<List<PlaybackDevice>>> watchers = [];
    private CancellationTokenSource? running;
    private (FamilyHubApi Api, List<PlaybackDevice> Devices, long At)? last;
    private long quickUntil;
    private TaskCompletionSource hurry = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public PlaybackDevicePoll(MusicSession session, RemoteControls controls)
    {
        this.session = session; this.controls = controls;
        controls.Changed += () => { if (Recent() is { } devices) Tell(watchers.ToArray(), devices); };
        session.RemotePressed += device => { controls.Sent(device); Hurry(); };
    }

    /// <summary>Something is about to change on a device: it is looked up now, and often for a moment.</summary>
    public void Hurry() { quickUntil = Environment.TickCount64 + QuickFor; hurry.TrySetResult(); }

    // The last answer as it stands now: the devices have not reported for as long as it has been here.
    private List<PlaybackDevice>? Recent() =>
        last is { } answer && ReferenceEquals(answer.Api, session.Api) && Environment.TickCount64 - answer.At is >= 0 and <= Pause + 1000 and var since
            ? answer.Devices.ConvertAll(device => device with { Age = device.Age + since / 1000d }) : null;

    private void Tell(IEnumerable<Action<List<PlaybackDevice>>> listeners, List<PlaybackDevice> devices)
    {
        var shown = devices.ConvertAll(controls.Shown);
        foreach (var watcher in listeners)
        {
            try { watcher(shown); }
            catch (Exception error) { session.Report("playback", "device_watcher_failed", error); }
        }
    }

    /// <summary>The device whose song stands in for this one's own: the one that played last. When the server knows none, because it was
    /// restarted or nothing has played yet, a device has to play to be shown. The one shown already may pause.</summary>
    public static PlaybackDevice? FindRemoteSource(List<PlaybackDevice> devices, string? shown)
    {
        var hasOwner = devices.Any(d => d.Active == true);
        return devices.Where(d => !d.This && (hasOwner ? d.Active == true : d.IsPlaying || d.Id == shown) && d.Track is not null
                && d.QueueRevision > 0 && d.Age < PlaybackDevice.OnlineSeconds)
            .OrderByDescending(d => d.IsPlaying).ThenBy(d => d.Age).FirstOrDefault();
    }

    public void Watch(Action<List<PlaybackDevice>> watcher)
    {
        if (!watchers.Add(watcher)) return;
        if (running is not null && Recent() is { } devices) Tell([watcher], devices);
        Update();
    }

    public void Unwatch(Action<List<PlaybackDevice>> watcher)
    {
        if (watchers.Remove(watcher)) Update();
    }

    public void Update()
    {
        if (session.UiActive && watchers.Count > 0)
        {
            if (running is null) _ = PollAsync(running = new());
        }
        else if (running is { } stopping)
        {
            running = null;
            // The poll disposes its own source when it ends; a poll that already ended has nothing left to cancel.
            try { stopping.Cancel(); } catch (ObjectDisposedException) { }
        }
    }

    private async Task PollAsync(CancellationTokenSource lifetime)
    {
        using (lifetime)
        {
            var token = lifetime.Token;
            try
            {
                while (!token.IsCancellationRequested)
                {
                    if (session.Connected && session.Api is { } api)
                    {
                        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                        timeout.CancelAfter(TimeSpan.FromSeconds(4));
                        try
                        {
                            var response = await api.GetPlaybackDevicesAsync(session.DeviceId, timeout.Token, background: true);
                            if (!token.IsCancellationRequested && ReferenceEquals(api, session.Api))
                            {
                                last = (api, response.Devices, Environment.TickCount64);
                                controls.Observe(response.Devices);
                                Tell(watchers.ToArray(), response.Devices);
                            }
                        }
                        catch (Exception e) when (e is HttpRequestException or FamilyHubApiException or OperationCanceledException
                            or ObjectDisposedException or InvalidDataException or System.Text.Json.JsonException) { }
                        // Android can surface a dropped connection as a raw socket or IO error after a long screen-off;
                        // the poll keeps going and reports it rather than ending quietly.
                        catch (Exception error) { session.Report("playback", "device_poll_failed", error); }
                    }
                    var looked = Environment.TickCount64;
                    while (true)
                    {
                        var left = (Environment.TickCount64 < quickUntil ? QuickPause : Pause) - (Environment.TickCount64 - looked);
                        if (left <= 0) break;
                        if (hurry.Task.IsCompleted) hurry = new(TaskCreationOptions.RunContinuationsAsynchronously);
                        await Task.WhenAny(Task.Delay((int)left, token), hurry.Task);
                        token.ThrowIfCancellationRequested();
                    }
                }
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { }
            finally
            {
                // A poll that ends for any reason clears itself, so the next Update starts a fresh one.
                if (ReferenceEquals(running, lifetime)) running = null;
            }
        }
    }
}
