using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// Films saved on this device: what the film pages and the player ask for, and the list shown without a server.
public partial class MoviesView
{
    private ElementReference savedHost;
    private IJSObjectReference? savedList;
    private bool watchingSaves;
    private long savesSent;
    private object MovieViewer => new { server = Session.Server, profile = Session.User };

    public sealed record SaveRequest(string ItemId, string Tmdb, string Kind, string Title, int? Year, string Audio, long Bytes, double Seconds, bool DeleteAfterWatching);

    private void WatchSaves()
    {
        if (watchingSaves) return;
        watchingSaves = true;
        Saves.Changed += SavesChanged;
    }

    private object SavesNow()
    {
        var saver = Saves.Saver;
        return new
        {
            device = DeviceInfo.Current.Idiom == DeviceIdiom.Phone ? "phone" : "device",
            stayOpen = OperatingSystem.IsIOS() || OperatingSystem.IsWindows(),
            free = Math.Max(0, Saves.FreeSpace - FilmSaver.Reserve),
            speed = saver?.Speed ?? 5,
            connection = MovieSaves.Connection,
            mobileData = Saves.MobileData,
            films = (saver?.Films ?? []).Select(film => new
            {
                key = film.Key, itemId = film.ItemId, tmdb = film.Tmdb, kind = film.Kind, title = film.Title, state = film.State, error = film.Error,
                bytes = film.Bytes, expected = film.ExpectedBytes, seconds = film.Seconds, saved = film.SavedSeconds, left = film.SecondsLeft,
                position = film.Position, positionPending = film.PositionPending, deleteAfter = film.DeleteAfterWatching, sound = film.Sound,
                subtitles = film.Subtitles.Select(track => new { language = track.Language, label = track.Label, file = track.File })
            })
        };
    }

    private void SavesChanged()
    {
        var mine = Interlocked.Increment(ref savesSent);
        _ = InvokeAsync(async () =>
        {
            if (closed.IsCancellationRequested || module is null || mine != Interlocked.Read(ref savesSent)) return;
            try { await module.InvokeVoidAsync("savesChanged", SavesNow()); }
            catch (Exception error) when (error is JSDisconnectedException or JSException or OperationCanceledException or ObjectDisposedException) { }
        });
    }

    private async Task ShowSavedFilms()
    {
        if (module is null || savedList is not null || closed.IsCancellationRequested) return;
        try { savedList = await module.InvokeAsync<IJSObjectReference>("openSavedFilms", savedHost, callback ??= DotNetObjectReference.Create(this), MovieViewer, SavesNow()); }
        catch (Exception error) when (error is JSDisconnectedException or JSException) { }
    }

    private async Task<bool> SavedFilmPlaying()
    {
        try { return savedList is not null && await savedList.InvokeAsync<bool>("isPlaying"); }
        catch (Exception error) when (error is JSDisconnectedException or JSException) { return false; }
    }

    private async Task CloseSavedFilms()
    {
        if (savedList is not { } list) return;
        savedList = null;
        try { await list.InvokeVoidAsync("close"); await list.DisposeAsync(); }
        catch (Exception error) when (error is JSDisconnectedException or JSException) { }
    }

    [JSInvokable] public object MovieSaved() => SavesNow();

    [JSInvokable]
    public string MovieSave(SaveRequest film)
    {
        if (Saves.Saver is not { } saver || film.Kind != "Movie" || film.Title.Length is 0 or > 300) return "";
        return saver.Add(new()
        {
            ItemId = film.ItemId, Tmdb = film.Tmdb, Kind = film.Kind, Title = film.Title, Year = film.Year, AudioLanguage = film.Audio,
            EstimatedBytes = Math.Max(0, film.Bytes), Seconds = Math.Max(0, film.Seconds), DeleteAfterWatching = film.DeleteAfterWatching
        }).Key;
    }

    [JSInvokable]
    public void MovieSaveChange(string key, string change)
    {
        if (Saves.Saver is not { } saver) return;
        switch (change)
        {
            case "pause": saver.Pause(key); break;
            case "resume": saver.Resume(key); break;
            case "delete": saver.Delete(key); break;
            case "mobile": Saves.MobileData = true; break;
            case "keep" or "delete-after": saver.SetDeleteAfterWatching(key, change == "delete-after"); break;
        }
    }

    [JSInvokable]
    public Task<bool> MovieSavedPosition(string key, double seconds, bool closing) =>
        Saves.Saver?.WatchedAsync(key, seconds, closing) ?? Task.FromResult(false);
}
