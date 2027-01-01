using System.Globalization;
using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

/// <summary>What an administrator chooses for a day. Every part but the word may stay empty.</summary>
public sealed record SpecialDay(string Word = "", string English = "", string Hungarian = "", string Phonetic = "", string Picture = "")
{
    public static readonly SpecialDay None = new();

    // As the server keeps it, so that a typed space at the end is no change.
    public SpecialDay Clean() => new(Word.Trim().ToUpperInvariant(), English.Trim(), Hungarian.Trim(), Phonetic.Trim(), Picture);

    // The server sends a word alone, or the word with its texts and picture.
    public static SpecialDay From(JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.String) return new SpecialDay(value.GetString()!).Clean();
        string Part(string name) => value.TryGetProperty(name, out var part) && part.ValueKind == JsonValueKind.String ? part.GetString()! : "";
        return new SpecialDay(Part("word"), Part("meaning_en"), Part("meaning_hu"), Part("phonetic"), Part("picture")).Clean();
    }

    public object Request(string date) => new { date, word = Word, meaning_en = English, meaning_hu = Hungarian, phonetic = Phonetic, picture = Picture.Length > 0 ? Picture : null };
}

/// <summary>The special days as the server has them, and the changes that are only on this device.</summary>
public sealed class SpecialDays(MusicSession session)
{
    private sealed record Reply(Dictionary<string, JsonElement> Overrides, string First);

    private readonly Dictionary<DateOnly, SpecialDay> saved = [];
    private Dictionary<DateOnly, SpecialDay> drafts = [];
    private string Store => $"wordle.special:{session.Server}:{session.User}";

    /// <summary>The first day whose word can still change; null until the server has answered.</summary>
    public DateOnly? First { get; private set; }

    public static string Key(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static bool TryDay(string? text, out DateOnly day) => DateOnly.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out day);

    public SpecialDay this[DateOnly day] => drafts.GetValueOrDefault(day) ?? Saved(day) ?? SpecialDay.None;
    public SpecialDay? Saved(DateOnly day) => saved.GetValueOrDefault(day);
    public SpecialDay? Draft(DateOnly day) => drafts.GetValueOrDefault(day);
    public IEnumerable<DateOnly> Coming => saved.Keys.Union(drafts.Keys).Where(day => day >= First).Order();

    public async Task Load(CancellationToken token)
    {
        var reply = await Request(HttpMethod.Get, null, token);
        saved.Clear();
        foreach (var (key, value) in reply.Overrides) if (TryDay(key, out var day)) saved[day] = SpecialDay.From(value);
        First = TryDay(reply.First, out var first) ? first : DateOnly.FromDateTime(DateTime.Now);
        try { drafts = JsonSerializer.Deserialize<Dictionary<DateOnly, SpecialDay>>(Preferences.Default.Get(Store, "{}")) ?? []; }
        catch (JsonException) { drafts = []; }
        foreach (var (day, draft) in drafts.ToArray()) if (day < First) drafts.Remove(day); else Change(day, draft);
    }

    /// <summary>What is on the screen for a day. It is a draft only while it differs from what the server has.</summary>
    public void Change(DateOnly day, SpecialDay now)
    {
        if (now.Clean() == (Saved(day) ?? SpecialDay.None)) drafts.Remove(day);
        else drafts[day] = now;
    }

    public void Keep() => Preferences.Default.Set(Store, JsonSerializer.Serialize(drafts));

    public async Task Save(DateOnly day, SpecialDay sent, CancellationToken token)
    {
        await Request(HttpMethod.Put, sent.Request(Key(day)), token);
        saved[day] = sent;
        // What was typed while the answer was on its way stays a change.
        if (Draft(day) is { } draft) Change(day, draft);
        Keep();
    }

    public async Task Remove(DateOnly day, CancellationToken token)
    {
        await Request(HttpMethod.Put, new { date = Key(day), word = (string?)null }, token);
        saved.Remove(day);
        drafts.Remove(day);
        Keep();
    }

    private Task<Reply> Request(HttpMethod method, object? body, CancellationToken token) => session.Api is { } api
        ? api.RequestJsonAsync<Reply>(method, "/api/wordle/overrides", body, token)
        : throw new HttpRequestException("There is no connection.");
}

public partial class DailyWordle
{
    private bool specialOpen;

    private void OpenSpecialDays() { specialOpen = true; settledBoard = BoardKey; }
    private async Task CloseSpecialDays()
    {
        specialOpen = false;
        StateHasChanged();
        await Task.Yield();
        await JS.InvokeVoidAsync("familyhub.focus", "dw-menu-open");
    }
}
