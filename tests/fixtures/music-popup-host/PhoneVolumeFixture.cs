using FamilyHub.Client.Core;

namespace MusicPopupHost;

/// <summary>A pretend Android volume with fifteen steps, as most phones have.</summary>
public sealed class PhoneVolumeFixture : PhoneVolume
{
    int step = 6;

    protected override int Steps => 15;
    protected override int Step { get => step; set => step = value; }

    public int Now => step;

    /// <summary>A press on the phone's own button.</summary>
    public void Louder() => step = Math.Min(15, step + 1);
}
