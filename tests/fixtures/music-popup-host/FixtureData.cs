using System.Runtime.CompilerServices;
using HarmonyLib;
using Microsoft.Maui.Storage;

namespace MusicPopupHost;

/// <summary>
/// Gives a host its own app data folder when FAMILYHUB_FIXTURE_DATA names one. Hosts running at the same time otherwise share the
/// folder, and one test then sends the changes another test keeps waiting.
/// </summary>
internal static class FixtureData
{
    static readonly string? Folder = Environment.GetEnvironmentVariable("FAMILYHUB_FIXTURE_DATA");

    [ModuleInitializer]
    internal static void Separate()
    {
        if (string.IsNullOrEmpty(Folder)) return;
        Directory.CreateDirectory(Folder);
        new Harmony("familyhub.fixture.data").Patch(AccessTools.PropertyGetter(typeof(FileSystem), nameof(FileSystem.AppDataDirectory)), prefix: new HarmonyMethod(typeof(FixtureData), nameof(Own)));
    }

    static bool Own(ref string __result) { __result = Folder!; return false; }
}
