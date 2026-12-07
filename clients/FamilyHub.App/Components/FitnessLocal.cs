using System.Security.Cryptography;
using System.Text;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

/// <summary>Files fitness screens keep on this device, separate for each server and profile.</summary>
static class FitnessLocal
{
    public static string Owner(MusicSession session) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(session.Server + "\n" + session.User)));

    public static string Folder()
    {
        try { return Microsoft.Maui.Storage.FileSystem.AppDataDirectory; }
        catch (Exception) { return Path.GetTempPath(); }
    }

    public static FitnessPhotos Photos(MusicSession session) => new(Path.Combine(Folder(), "record-photos-" + Owner(session)));
}
