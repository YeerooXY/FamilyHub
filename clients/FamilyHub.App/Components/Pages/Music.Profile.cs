using FamilyHub.Client.Core;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    private string server = "", profileName = "";
    private bool profileMenu, addingProfile;
    private async Task OpenSettings()
    {
        profileMenu = false;
        await JS.InvokeVoidAsync("familyhub.closeDialog", "profile-menu", "content");
        await Navigate("Preferences");
    }

    private string? EntryMessage => Session.Message == "Choose who's listening." || Session.MessageLevel == "success" ? null : Session.Message;
    private bool EntryScreen => view == "Settings" || string.IsNullOrEmpty(Session.User) || Session.NeedsProfileSelection;
    private ListenerProfile CurrentProfile => Session.Profiles.FirstOrDefault(p => p.Id == Session.User)
        ?? new ListenerProfile { Id = Session.User, Name = Session.ProfileName };
    private ListenerProfile? protectedProfile;
    private string profilePassword = "", profilePasswordRepeat = "";
    private double[]? profileAvatarStart;
    private bool showPassword;
    private void ShowAddProfile() { CancelProfilePassword(); addingProfile = true; pendingFocus = "new-profile-name"; }
    private void CancelAddProfile() { addingProfile = false; pendingFocus = "add-profile"; }
    private void OpenProfileMenu() => profileMenu = true;
    private FeedbackDialog? feedbackDialog;
    private string? feedbackProfile;

    private async Task OpenProfileFeedback()
    {
        await JS.InvokeVoidAsync("familyhub.closeDialog", "profile-menu", "profile-toggle");
        profileMenu = false;
        if (feedbackDialog is not null) await feedbackDialog.OpenAsync("profile-toggle");
    }

    private Task OpenImportFeedback() => feedbackDialog?.OpenAsync("report-import-problem", "import-failed") ?? Task.CompletedTask;
    private Task OpenPlaybackFeedback() => feedbackDialog?.OpenAsync("report-playback-problem", "playback-failed") ?? Task.CompletedTask;
    private async Task PickProfile(ListenerProfile profile)
    {
        if (busy || protectedProfile is not null) return;
        CancelAddProfile(); CancelProfilePassword();
        error = null;
        if (!profile.RequiresPassword) { await ChooseProfile(profile.Id); return; }
        var avatarStart = await JS.InvokeAsync<double[]?>("familyhub.profileAvatarBounds", "profile-choice-" + profile.Id);
        if (protectedProfile is not null) return;
        profileAvatarStart = avatarStart;
        protectedProfile = profile;
        pendingFocus = "profile-password";
    }
    private void ClosePasswordCard()
    {
        if (busy || protectedProfile is not { } opened) return;
        pendingFocus = "profile-choice-" + opened.Id;
        error = null;
        CancelProfilePassword();
    }
    private void CancelProfilePassword() { protectedProfile = null; profilePassword = ""; profilePasswordRepeat = ""; showPassword = false; }
    private async Task SignInToProfile()
    {
        if (busy || protectedProfile is not { } profile) return;
        var password = profilePassword;
        if (password.Length == 0 || (profile.NeedsPasswordSetup && (password.Length < 8 || password != profilePasswordRepeat))) return;
        profilePassword = ""; profilePasswordRepeat = "";
        await ChooseProfile(profile.Id, password, profile.NeedsPasswordSetup);
        if (!Session.NeedsProfileSelection) CancelProfilePassword();
        else if (Session.Profiles.FirstOrDefault(item => item.Id == profile.Id) is { } refreshed)
        {
            protectedProfile = refreshed;
            pendingFocus = "profile-password";
        }
        else ClosePasswordCard();
    }
    private Task ChooseProfile(string id, string? password = null, bool createPassword = false) => Run(async () =>
    {
        await Session.SavePlaybackAsync(Player.CaptureResume());
        await Player.StopAsync();
        await Session.SelectProfileAsync(id, password, createPassword);
        ResetProfileView(fromProfilePicker: true);
    });
    private Task CreateProfile() => Run(async () => { await Session.CreateProfileAsync(profileName); await Session.SavePlaybackAsync(Player.CaptureResume()); await Player.StopAsync(); ResetProfileView(); await Session.SelectProfileAsync(Session.Profiles.Last().Id); });
    private Task SwitchProfile() => Run(async () => { await Session.SavePlaybackAsync(Player.CaptureResume()); await Player.StopAsync(); await Session.SwitchProfileAsync(); ResetProfileView(); });
    private void ResetProfileView(bool fromProfilePicker = false)
    {
        var keepDeepLink = (EntryScreen || fromProfilePicker) && (ServerSettingsOpen || view == "Wordle");
        navigationDelay?.Cancel();
        CancelCatalogueVisit();
        recentViews.Clear();
        CancelSearch();
        viewHistory.Clear(); movieRoute = null;
        CancelAlbumLookup(); fullAlbum = preparedAlbum = null; albumWaiting = null;
        view = "Hub"; profileMenu = false; addingProfile = false; selectedId = ""; selectedAlbum = null; selectedArtist = null; artistSongs = null; editing = null; CancelArtistLookup(); ClearPlaylists(); CancelOnline(); selectedOnline = null; onlineSongs = null;
        searchResults = []; filter = ""; genre = ""; showPlaybackCache = false;
        playlistFilter = "All"; playlistSearch = ""; playlistSort = "Recent";
        pendingFocus = "content";
        if (keepDeepLink) { lastRoute = null; ApplyDeepLink(); }
    }
    private Task Connect() => Run(async () =>
    {
        try
        {
            await Session.ConnectServerAsync(server, async () =>
            {
                await Session.SavePlaybackAsync(Player.CaptureResume());
                await Player.StopAsync();
            });
            connectFailed = false;
            ResetProfileView();
        }
        catch (Exception failure) when (failure is OperationCanceledException or FamilyHubApiException { StatusCode: >= 500 } ||
            failure.InnerException is HttpRequestException { HttpRequestError: not HttpRequestError.SecureConnectionError })
        {
            connectFailed = true;
        }
        catch { connectFailed = false; throw; }
    });
}
