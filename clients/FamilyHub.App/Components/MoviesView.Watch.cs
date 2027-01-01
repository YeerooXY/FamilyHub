using System.Text.Json;
using System.Text.RegularExpressions;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

/// <summary>An invitation to watch together that was accepted on any screen. The film page takes it once, for that profile only.</summary>
public sealed class WatchCall(string user, string room)
{
    private bool taken;
    public string? Take(string profile)
    {
        if (taken || profile != user) return null;
        taken = true;
        return room;
    }
}

// Watching together: the room lives on the server (music_web/listening/watch_together.py), and movie-watch.js follows it.
public partial class MoviesView
{
    [Parameter] public WatchCall? Watch { get; set; }

    protected override Task OnParametersSetAsync() => JoinWatch();

    private async Task JoinWatch()
    {
        if (shelf is null || closed.IsCancellationRequested || Watch?.Take(Session.User) is not { } room) return;
        try { await shelf.InvokeVoidAsync("joinWatch", room); }
        catch (Exception error) when (error is JSDisconnectedException or JSException or OperationCanceledException) { }
    }

    // Only the calls of a watch room pass; everything else on the server stays out of reach of this method.
    [GeneratedRegex(@"^(rooms|[A-Za-z0-9_-]{10,60}/(join|leave|invite|media|loading|loaded|break|choose|chat|state(\?since=\d{1,16}&after=\d{1,16})?))$")]
    private static partial Regex WatchPath();

    /// <summary>One call of a watch room. Answers as JSON text; a refusal carries its HTTP status, 0 means that no answer came.</summary>
    [JSInvokable]
    public async Task<string> MovieWatch(string method, string path, JsonElement? body)
    {
        static string Error(string text, int status = 0) => JsonSerializer.Serialize(new { error = text, status });
        if (closed.IsCancellationRequested || Session.Api is not { } api) return Error("Sign in again and try again.");
        if (method is not ("GET" or "POST" or "PUT") || !WatchPath().IsMatch(path)) return Error("", 400);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(closed.Token);
        timeout.CancelAfter(TimeSpan.FromSeconds(8));
        try
        {
            var reply = await api.RequestJsonAsync<JsonElement>(new HttpMethod(method), "/api/watch/" + path, body, timeout.Token, background: method == "GET");
            return reply.GetRawText();
        }
        catch (FamilyHubApiException error) { return Error(error.Message, error.StatusCode); }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or InvalidDataException or ObjectDisposedException)
        { return Error("The server did not respond. Try again."); }
    }

    /// <summary>The family, and who has the app open now.</summary>
    [JSInvokable]
    public async Task<object> MovieWatchPeople()
    {
        IReadOnlyList<string> here = [];
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(closed.Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(4));
            if (Session.Api is { } api) here = (await api.GetTogetherAsync(timeout.Token)).Here;
        }
        catch (Exception error) when (error is FamilyHubApiException or HttpRequestException or OperationCanceledException or InvalidDataException or ObjectDisposedException) { }
        return Session.Profiles.Select(profile => new
        {
            id = profile.Id, name = profile.Name, color = profile.Color, me = profile.Id == Session.User, here = here.Contains(profile.Id)
        });
    }

    [JSInvokable]
    public async Task<string> MovieWatchPicture(string id)
    {
        try
        {
            return Session.Profiles.FirstOrDefault(profile => profile.Id == id) is { } person
                ? await ProfileImages.GetAsync(Session, person, closed.Token) ?? "" : "";
        }
        catch (Exception error) when (error is OperationCanceledException or ObjectDisposedException) { return ""; }
    }
}
