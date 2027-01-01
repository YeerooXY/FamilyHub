using FamilyHub.App.Services;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    private string settingsSection = "general";
    private bool ServerSettingsOpen => view == "Preferences" && settingsSection == "server" && !SearchingSettings;
    private bool settingsDrilled;
    private string settingsQuery = "";
    private string? settingsSearchTarget;
    private bool SearchingSettings => !string.IsNullOrWhiteSpace(settingsQuery);
    private async Task ClearSettingsSearch()
    {
        await JS.InvokeVoidAsync("familyhub.focus", "settings-search");
        settingsQuery = "";
    }

    private async Task OpenSetting((string Section, string Target) setting)
    {
        await JS.InvokeVoidAsync("familyhub.focus", "settings-exit");
        settingsQuery = "";
        settingsSection = setting.Section;
        settingsDrilled = true;
        settingsSearchTarget = setting.Target;
    }
    private async Task SetLanguage(ChangeEventArgs args)
    {
        Language.Save(args.Value?.ToString());
        await ApplyLanguage();
    }

    private async Task ApplyLanguage()
    {
        try
        {
            await using var module = await JS.InvokeAsync<IJSObjectReference>("import", "./strings.js");
            await module.InvokeVoidAsync("setLanguage", Language.Language);
        }
        catch (Exception error) when (PlaybackInterop.IsUnavailable(error))
        {
            PlaybackInterop.Report("familyhub.strings", error);
        }
    }

    private int settingsSelectVersion;
    private async Task SelectSettingsSection(string section)
    {
        var version = ++settingsSelectVersion;
        var phone = await JS.InvokeAsync<bool>("familyhub.isPhone");
        if (version != settingsSelectVersion) return;
        await JS.InvokeVoidAsync("familyhub.focus", phone ? "settings-exit" : "settings-" + section);
        if (version != settingsSelectVersion) return;
        settingsSection = section;
        settingsQuery = "";
        settingsDrilled = true;
        if (phone) pendingFocus = "settings-category";
    }

    private async Task BackFromSettings()
    {
        if (settingsQuery.Length > 0) { await ClearSettingsSearch(); return; }
        if (settingsDrilled && await PlaybackInterop.InvokeOrAsync(JS, "familyhub.isPhone", MusicPlayer.KeepsOwnVolume))
        {
            await PlaybackInterop.TryInvokeVoidAsync(JS, "familyhub.focus", "settings-exit");
            settingsDrilled = false;
            pendingFocus = "settings-" + settingsSection;
            return;
        }
        await PlaybackInterop.TryInvokeVoidAsync(JS, "familyhub.focus", "content");
        if (viewHistory.CanBack) await StepHistory(false);
        else await Navigate("Hub");
        pendingFocus = "profile-toggle";
    }
    private string theme = "classic";
    private bool themeEffects = true;
    public sealed record ThemeOption(string Id, string Label, string Color = "");
    private List<ThemeOption> themes = [];
    private bool sidebarCollapsed;
    private int sidebarWidth = 232;
    public sealed record Appearance(string Theme = "classic", bool Collapsed = false, bool Effects = true, int Width = 232);
    private string AppearanceKey => Session.Server + "\n" + Session.User;
    private async Task SetTheme(ChangeEventArgs args)
    {
        theme = themes.Any(option => option.Id == args.Value?.ToString()) ? args.Value!.ToString()! : "classic";
        await JS.InvokeVoidAsync("familyhub.saveAppearance", AppearanceKey, theme, sidebarCollapsed, themeEffects, sidebarWidth);
    }
    private async Task SetEffects(ChangeEventArgs args)
    {
        themeEffects = args.Value is true;
        await JS.InvokeVoidAsync("familyhub.saveAppearance", AppearanceKey, theme, sidebarCollapsed, themeEffects, sidebarWidth);
    }
    private int? crossfadePreview;
    private async Task SetCrossfade(int seconds)
    {
        Player.AutoDj = seconds > 0;
        if (seconds > 0) Player.CrossfadeSeconds = seconds;
        crossfadePreview = null;
        await Session.SavePreferencesAsync(SavedVolume, Player.Shuffle, Player.AutoDj, crossfadeSeconds: seconds > 0 ? seconds : Session.PlaybackPreferences.CrossfadeSeconds);
    }
    private bool mappingsOpen, mappingsLoaded;
    private void ToggleMappings()
    {
        mappingsOpen = !mappingsOpen;
        mappingsLoaded |= mappingsOpen;
    }
}
