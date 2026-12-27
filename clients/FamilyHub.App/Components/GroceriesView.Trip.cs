using System.Text.Json;
using FamilyHub.Client.Core;
using static FamilyHub.App.Components.GroceryModels;

namespace FamilyHub.App.Components;

// Shopping together (27 Dec 2026): who is at the shop, who was asked to go, and ticks that work without a connection.
// A tick counts on this device at once and is kept there until the server has it, also after the app was closed.
public partial class GroceriesView
{
    private readonly Dictionary<string, bool> ticks = [];
    private Shopper[] shoppers = [];
    private Ask[] asks = [];
    private bool sendingTicks, startOwed;
    private int ticksSent; // an answer asked for before a tick arrived shows the item as it was

    public IReadOnlyList<Shopper> Shoppers => shoppers;
    public IReadOnlyList<Ask> Asks => asks;
    public string Me => Session.User;
    public bool Shopping => startOwed || shoppers.Any(shopper => shopper.User == Me);
    public string NameOf(string id) => Profiles.FirstOrDefault(profile => profile.Id == id)?.Name ?? "";
    public bool Unsent(string id) => ticks.ContainsKey(id);

    private Item[] WithTicks(Item[] fresh) => ticks.Count == 0 ? fresh : fresh.Select(item =>
        ticks.TryGetValue(item.Id, out var done) && done != item.Done ? item with { Done = done, DoneBy = done ? Me : null } : item).ToArray();

    // The list as it was last seen on this device, for a shop without signal.
    private async Task LoadKept()
    {
        var kept = await Script<string>("keptList", Me);
        if (string.IsNullOrEmpty(kept)) return;
        try
        {
            if (JsonSerializer.Deserialize<KeptList>(kept) is not { } list) return;
            foreach (var (id, done) in list.Ticks) ticks.TryAdd(id, done);
            startOwed |= list.StartOwed;
            items = WithTicks(loaded ? items : list.Items);
            if (!loaded) shoppers = list.Shoppers;
            loaded = true;
            StateHasChanged();
        }
        catch (JsonException problem) { Session.Report("groceries", "kept_list_failed", problem); }
        if (ticks.Count > 0 || startOwed) _ = SendTicks(); // nothing on screen waits for the network
    }

    private Task Keep() => Script("keepList", Me, JsonSerializer.Serialize(new KeptList(items, new(ticks), shoppers, startOwed)));

    public string[] Usual { get; private set; } = [];

    private async Task Received(ListResponse answer)
    {
        var before = items.Select(item => item.Id).ToHashSet();
        Usual = answer.Usual ?? [];
        items = WithTicks(answer.Items ?? items);
        (shoppers, asks) = (answer.Shoppers ?? [], answer.Asks ?? []);
        await InvokeAsync(async () =>
        {
            await Keep();
            // The person in the shop hears of what is added while they walk.
            if (before.Count > 0 && Shown.Kind == "shop" && items.Where(item => !item.Done && item.AddedBy != Me && !before.Contains(item.Id)).ToArray() is { Length: > 0 } added)
                await Tell(added.Length == 1 ? L["{0} added {1}", NameOf(added[0].AddedBy), added[0].Name].Value : L["{0} new items on the list", added.Length].Value);
        });
    }

    public async Task Tick(Item item)
    {
        var done = !item.Done;
        ticks[item.Id] = done;
        items = items.Select(entry => entry.Id == item.Id ? entry with { Done = done, DoneBy = done ? Me : null } : entry).ToArray();
        Announce(done ? L["{0} is in the basket", item.Name].Value : L["{0} is back on the list", item.Name].Value);
        await Keep();
        await SendTicks();
    }

    // One at a time and in order. Without a connection they stay here; the next refresh of the list sends them.
    private async Task SendTicks()
    {
        if (sendingTicks || Session.Api is not { } api) return;
        sendingTicks = true;
        try
        {
            if (startOwed) await Ask(api, HttpMethod.Post, "/api/groceries/trip");
            while (ticks.Count > 0)
            {
                var (id, done) = ticks.First();
                try
                {
                    await Ask(api, HttpMethod.Patch, $"/api/groceries/items/{id}", new { done });
                    if (ticks.TryGetValue(id, out var now) && now == done) ticks.Remove(id);
                }
                catch (FamilyHubApiException problem) when ((int?)problem.StatusCode is >= 400 and < 500 and not 401 and not 429)
                {
                    ticks.Remove(id); // taken off the list on another device
                }
                ticksSent++;
            }
        }
        catch (Exception problem) when (problem is HttpRequestException or FamilyHubApiException or OperationCanceledException) { }
        finally { sendingTicks = false; }
        if (lifetime.IsCancellationRequested) return;
        await InvokeAsync(async () =>
        {
            StateHasChanged();
            await Keep();
        });
    }

    private async Task Ask(FamilyHubApi api, HttpMethod method, string path, object? change = null)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        var answer = await api.RequestJsonAsync<TripResponse>(method, path, change ?? new { }, timeout.Token, background: true);
        if (answer.Shoppers is not null) startOwed = false;
        Took(answer);
    }

    private void Took(TripResponse answer)
    {
        if (answer.Shoppers is { } who) shoppers = who;
        if (answer.Asks is { } asked) asks = asked;
    }

    // Opens at once; the family hears of it as soon as there is a connection.
    public async Task StartShopping()
    {
        var tell = !Shopping;
        startOwed |= tell;
        await Open(new("shop", "", "gro-trip-start"), "gro-shop-title");
        if (!tell) return;
        await Keep();
        await SendTicks();
    }

    public async Task FinishShopping()
    {
        await SendTicks();
        if (ticks.Count > 0 || startOwed)
        {
            error = L["What you ticked is kept on this device. Finish when you are connected again."].Value;
            StateHasChanged();
            return;
        }
        var answer = await Send((api, token) => api.RequestJsonAsync<TripResponse>(HttpMethod.Post, "/api/groceries/trip/finish", new { }, token),
            "The shopping could not be finished. Try again.");
        if (answer is null) return;
        Took(answer);
        var bought = items.Any(item => item.Done && (shoppers.Length == 0 || item.DoneBy == Me));
        items = items.Where(item => !item.Done || shoppers.Length > 0 && item.DoneBy != Me).ToArray();
        revision = null;
        await Keep();
        _ = LoadPrices();
        var left = items.Count(item => !item.Done);
        if (bought) await Turn(new("bill", "", "gro-tab-list"), "gro-bill-total");
        else await Back("gro-tab-list");
        await Tell(left == 0 ? L["Everything is bought"].Value : left == 1 ? L["1 item stays on the list"].Value : L["{0} items stay on the list", left].Value);
    }

    public async Task<bool> AskToShop(string user)
    {
        var answer = await Send((api, token) => api.RequestJsonAsync<TripResponse>(HttpMethod.Put, $"/api/groceries/asks/{Uri.EscapeDataString(user)}", new { }, token),
            "The request could not be sent. Try again.", full: "They are already shopping.");
        if (answer is null) return false;
        Took(answer);
        StateHasChanged();
        await Tell(L["{0} will see it in FamilyHub", NameOf(user)].Value);
        return true;
    }

    public async Task DropAsk(string user)
    {
        var answer = await Send((api, token) => api.RequestJsonAsync<TripResponse>(HttpMethod.Delete, $"/api/groceries/asks/{Uri.EscapeDataString(user)}", null, token),
            "The change could not be saved. Try again.");
        if (answer is null) return;
        Took(answer);
        StateHasChanged();
        await Task.Yield();
        await Focus("gro-trip-start");
    }
}
