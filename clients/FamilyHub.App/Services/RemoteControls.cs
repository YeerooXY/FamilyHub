using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

/// <summary>What is changed here on another device: its volume, shuffle, repeat, play or pause, and stop. A choice shows at once and
/// holds until that device reports it. A choice that does not arrive gives way to the device's own state.</summary>
public sealed class RemoteControls(MusicSession session, TimeProvider? clock = null)
{
    public const string Volume = "volume", Shuffle = "shuffle", Repeat = "repeat", Stop = "stop", Playing = "playing";

    // A device answers within a second over its open request and within five with its check-in. In the first second a report from
    // before the press can still arrive. A device that collects a press checks in again at once, so its last word counts after three.
    private const double HoldSeconds = 12, SettleSeconds = 1, LastWordSeconds = 3;
    // A slider that is being dragged sends its latest value, one request at a time.
    private const int VolumePause = 150;

    private sealed class Wish(PlaybackDevice before, object value, double? position, TimeProvider clock)
    {
        /// <summary>The device as it was when this was chosen.</summary>
        public PlaybackDevice Before { get; } = before;
        /// <summary>The device has reported this choice since.</summary>
        public bool Taken { get; set; }
        public object Value { get; set; } = value;
        public double? Position { get; set; } = position;
        public bool Sending { get; set; } = true;
        private long at = clock.GetTimestamp();
        public double Age => clock.GetElapsedTime(at).TotalSeconds;
        public void Renew() => at = clock.GetTimestamp();
    }

    // A press for another device: when it was made, when it last still waited at the server, and that device's name.
    private readonly record struct Press(long At, long Waited, string Name);

    private readonly TimeProvider clock = clock ?? TimeProvider.System;
    private readonly Dictionary<(string Device, string What), Wish> wishes = [];
    private readonly Dictionary<string, double> audible = [];
    private readonly Dictionary<string, Press> presses = [];
    private IReadOnlyList<PlaybackDevice> known = [];

    /// <summary>A choice was made or taken back: the devices show differently.</summary>
    public event Action? Changed;

    /// <summary>The server took a press, and the device whose name comes with this never collected it.</summary>
    public event Action<string>? Lost;

    /// <summary>Why a device does not take a change; its name goes in the gap.</summary>
    public static string WhyNot(PlaybackDevice device, string what) => what == Volume && (device.Kind is "iphone" or "ipad" || device is { Kind: "android", Accepts.Count: > 0 })
        ? "{0} uses its own volume buttons." : "Update FamilyHub on {0} to change this from here.";

    /// <summary>The device with what was chosen for it here.</summary>
    public PlaybackDevice Shown(PlaybackDevice device)
    {
        foreach (var ((id, what), wish) in wishes)
        {
            if (id != device.Id || Reports(device, what, wish.Value)) continue;
            device = what switch
            {
                Volume => device with { Volume = (double)wish.Value },
                Shuffle => device with { Shuffle = (bool)wish.Value },
                Repeat => device with { RepeatMode = (string)wish.Value },
                Stop => device with { Track = null, Playing = false, Status = "paused" },
                _ when wish.Value is true => device with { Playing = true, Status = "playing", Position = wish.Position ?? device.Position, Age = Math.Min(device.Age, wish.Age) },
                _ => device with { Playing = false, Status = "paused", Position = wish.Position ?? device.Position }
            };
        }
        return device;
    }

    /// <summary>The server took a press for this device.</summary>
    public void Sent(string device) => presses[device] = new(clock.GetTimestamp(), clock.GetTimestamp(), known.FirstOrDefault(d => d.Id == device)?.Name ?? "");

    // A device collects a press with a check-in, and stays in the list for fifteen seconds after it. One that is gone earlier, or lets a
    // press wait for longer than two check-ins, does not get it.
    private void FollowPresses(IReadOnlyList<PlaybackDevice> devices)
    {
        foreach (var (id, press) in presses.ToArray())
        {
            var age = clock.GetElapsedTime(press.At).TotalSeconds;
            var device = devices.FirstOrDefault(d => d.Id == id);
            if (device is { Waiting: true } && age <= HoldSeconds) { presses[id] = press with { Waited = clock.GetTimestamp() }; continue; }
            // This answer can be from just before the press.
            if (device is { Waiting: false } && age <= SettleSeconds) continue;
            presses.Remove(id);
            var lost = device?.Waiting ?? clock.GetElapsedTime(press.Waited).TotalSeconds < PlaybackDevice.OnlineSeconds;
            if (lost && (device?.Name ?? press.Name) is { Length: > 0 } name) Lost?.Invoke(name);
        }
        known = devices;
    }

    /// <summary>Lets go of the choices these devices report themselves, and of those they never took.</summary>
    public void Observe(IReadOnlyList<PlaybackDevice> devices)
    {
        FollowPresses(devices);
        foreach (var (key, wish) in wishes.ToArray())
        {
            if (wish.Sending) continue;
            var device = devices.FirstOrDefault(d => d.Id == key.Device);
            var reported = device is not null && Reports(device, key.What, wish.Value);
            // What it did not have before came from this press. If it reports something else after that, somebody there changed it again.
            wish.Taken |= reported && !Reports(wish.Before, key.What, wish.Value);
            if (wish.Age <= SettleSeconds) continue;
            // It has the press and says something else: it was changed again there before this look, or it could not be done.
            var refused = device is { Waiting: false, Age: >= LastWordSeconds } && device.Age < wish.Age;
            if (device is null || wish.Age > HoldSeconds || reported || wish.Taken || refused) wishes.Remove(key);
        }
    }

    private static bool Reports(PlaybackDevice device, string what, object value) => what switch
    {
        Volume => device.Volume is { } volume && Math.Abs(volume - (double)value) < .005,
        Shuffle => device.Shuffle == (bool)value,
        Repeat => device.RepeatMode == (string)value,
        Stop => device.Track is null,
        _ => device.IsPlaying == (bool)value
    };

    public Task<bool> SetVolumeAsync(PlaybackDevice device, double value)
    {
        value = Math.Clamp(value, 0, 1);
        // Unmuting goes back to the last volume that could be heard.
        if (value > .05) audible[device.Id] = value;
        return SetAsync(device, Volume, value);
    }

    // A second press can come before the screen has drawn the first: each one starts from what was chosen last.
    public Task<bool> ToggleMuteAsync(PlaybackDevice device)
    {
        var volume = Shown(device).Volume ?? 0;
        if (volume > 0) audible[device.Id] = volume;
        return SetAsync(device, Volume, volume > 0 ? 0d : audible.GetValueOrDefault(device.Id, .5));
    }

    public Task<bool> ToggleShuffleAsync(PlaybackDevice device) => SetAsync(device, Shuffle, Shown(device).Shuffle != true);

    public Task<bool> ToggleRepeatAsync(PlaybackDevice device) => SetAsync(device, Repeat, QueueSongs.NextRepeat(Shown(device).RepeatMode));

    /// <summary>Plays or pauses there, from the position its song has now.</summary>
    public Task<bool> SetPlayingAsync(PlaybackDevice device, bool play, double? position) => SetAsync(device, Playing, play, position);

    /// <summary>Ends the music there. The device keeps its list, and leaves the devices that play.</summary>
    public Task<bool> StopAsync(PlaybackDevice device) => SetAsync(device, Stop, true);

    /// <summary>False when the choice did not reach the device.</summary>
    private async Task<bool> SetAsync(PlaybackDevice device, string what, object value, double? position = null)
    {
        var key = (device.Id, what);
        if (wishes.TryGetValue(key, out var wish) && wish.Sending)
        {
            // The request under way is followed by one with the latest choice.
            wish.Value = value; wish.Position = position; Changed?.Invoke();
            return true;
        }
        wishes[key] = wish = new(device, value, position, clock);
        Changed?.Invoke();
        try
        {
            object sent;
            do
            {
                sent = wish.Value;
                await (what switch
                {
                    Playing => session.ControlPlaybackAsync(device.Id, sent is true ? "play" : "pause"),
                    Stop => session.ControlPlaybackAsync(device.Id, Stop),
                    _ => session.ControlPlaybackAsync(device.Id, what, value: sent)
                });
                wish.Renew();
                if (what == Volume) await Task.Delay(VolumePause);
            } while (!Equals(sent, wish.Value));
            return true;
        }
        catch (Exception e) when (e is HttpRequestException or FamilyHubApiException or OperationCanceledException or ObjectDisposedException or InvalidOperationException)
        {
            wishes.Remove(key); Changed?.Invoke();
            return false;
        }
        finally { wish.Sending = false; }
    }
}
