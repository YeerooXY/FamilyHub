using CommunityToolkit.Maui.Views;
using FamilyHub.Client.Core;
using System.Diagnostics;

namespace FamilyHub.App.Services;

public sealed partial class MusicPlayer
{
    private void ApplyVolumes()
    {
        outgoingVolume = TrackVolume(Current);
        incomingVolume = blending ? TrackVolume(preparedTrack) : 0;
        ApplyFadeVolumes();
    }

    private double TrackVolume(MusicTrack? track)
    {
        var db = NormalizationGainDb(track, session.PlaybackPreferences.VolumeLevel, session.EvenSongVolume);
        // Native deck volume tops out at unity. Positive gain can use headroom below it.
        return Math.Min(1, volume * Math.Pow(10, db / 20));
    }

    public static double NormalizationGainDb(MusicTrack? track, string level, bool enabled = true)
    {
        if (!enabled || track?.Lufs is not { } lufs || !double.IsFinite(lufs)
            || track.TruePeak is not { } peak || !double.IsFinite(peak)) return 0;
        var target = level switch
        {
            "loud" => -11,
            "normal" => -14,
            "quiet" => -19,
            _ => throw new ArgumentException("Choose Loud, Normal or Quiet volume level.")
        };
        return Math.Min(6, Math.Min(target - lufs, -1 - peak));
    }

    public Task SetVolumeAsync(double value) => MainThread.InvokeOnMainThreadAsync(() =>
    {
        if (!double.IsFinite(value)) throw new ArgumentOutOfRangeException(nameof(value));
        volume = Math.Clamp(value, 0, 1); ApplyVolumes(); Changed?.Invoke();
    });

    /// <summary>Phones and tablets set the volume with their own buttons. A Mac reports itself as iOS too, and has a slider.</summary>
    public static bool KeepsOwnVolume => OperatingSystem.IsAndroid() || OperatingSystem.IsIOS() && !OperatingSystem.IsMacCatalyst();

    /// <summary>Keeps volume, shuffle and repeat for the next start. The volume chosen on a computer is not applied on a phone, so a
    /// phone does not overwrite it either.</summary>
    public Task SavePreferencesAsync() => session.SavePreferencesAsync(KeepsOwnVolume ? session.PlaybackPreferences.Volume : Volume,
        FollowingHost ? session.PlaybackPreferences.Shuffle : Shuffle, repeatMode: RepeatMode);

    public Task SetEvenSongVolumeAsync(bool enabled) => MainThread.InvokeOnMainThreadAsync(() =>
    {
        session.SetEvenSongVolume(enabled);
        ApplyVolumes();
        Changed?.Invoke();
    });
}
