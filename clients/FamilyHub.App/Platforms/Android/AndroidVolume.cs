using Android.Content;
using Android.Media;
using FamilyHub.Client.Core;

namespace FamilyHub.App;

/// <summary>Android's volume for music, which an app may set. iOS leaves it to the buttons.</summary>
internal sealed class AndroidVolume : PhoneVolume
{
    private readonly AudioManager? audio = Android.App.Application.Context.GetSystemService(Context.AudioService) as AudioManager;

    protected override int Steps => audio is null or { IsVolumeFixed: true } ? 0 : audio.GetStreamMaxVolume(Android.Media.Stream.Music);

    protected override int Step
    {
        get => audio!.GetStreamVolume(Android.Media.Stream.Music);
        // Android may refuse, for example to protect the ears in headphones. The other device then sees the volume that stayed.
        set { try { audio!.SetStreamVolume(Android.Media.Stream.Music, value, 0); } catch (Java.Lang.SecurityException) { } }
    }
}
