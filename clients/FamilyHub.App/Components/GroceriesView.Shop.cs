using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using static FamilyHub.App.Components.GroceryModels;
using static FamilyHub.App.Components.GroceryPriceModels;
using static FamilyHub.App.Components.GroceryShopModels;

namespace FamilyHub.App.Components;

// The Shop section (27 Dec 2026): which shops this device looks at, their shelves, and + and - on every product.
// What was loaded stays here, so Back shows a page at once and where it was.
public partial class GroceriesView
{
    [Inject] private IPlaceFinder Places { get; set; } = default!;

    private readonly Dictionary<string, (ShopFront Front, DateTime At)> fronts = [];
    private readonly Dictionary<string, (AisleGoods Goods, DateTime At)> aisleGoods = [];
    private readonly Dictionary<string, int> wanted = []; // amounts on their way to the server, by product
    private readonly HashSet<string> sendingCounts = [];
    private ShoppingPlace here = new();
    private bool hereKnown, settled;
    private int frontRun, findRun;

    public ShoppingPlace Here => here;
    public PricesResponse? Prices => prices;
    public string Finding { get; private set; } = "";
    public Good[]? Found { get; private set; }
    public string FoundFor { get; private set; } = "";
    public bool FrontFailed { get; private set; }
    public Dictionary<string, int> Kinds { get; } = []; // the kind chosen in each aisle

    // Null until this device's place and the prices are known.
    public Shop[]? Shops => !hereKnown ? null : here.Shops is { Length: > 0 } near
        ? near.Select(shop => prices?.Shops.FirstOrDefault(entry => entry.Id == shop.Id) is { } known ? known with { Distance = shop.Distance } : shop).ToArray()
        : prices?.Shops;

    public Shop? Shop => Shops is { Length: > 0 } shops ? shops.FirstOrDefault(shop => shop.Id == here.Shop) ?? shops[0] : null;
    public ShopFront? Front => Shop is { } shop && fronts.TryGetValue(shop.Id, out var front) ? front.Front : null;
    private string ShopsQuery => here.Shops is { Length: > 0 } near ? "?shops=" + string.Join(',', near.Select(shop => Uri.EscapeDataString(shop.Id))) : "";

    // The photo beside an item: its own product's, else that of the offer whose price stands in the row: the one given, or a cheapest one.
    public string? PhotoOf(Item item, Offer? offer = null)
    {
        if (item.Picture) return item.Product;
        offer ??= prices?.Items.GetValueOrDefault(item.Id)?.Values.OrderBy(entry => entry.Cost).ThenBy(entry => !entry.Picture).FirstOrDefault();
        return offer is { Picture: true } ? offer.Product : null;
    }

    private async Task LoadPlace()
    {
        try
        {
            if (await Script<string>("keptPlace", Me) is { Length: > 0 } kept && JsonSerializer.Deserialize<ShoppingPlace>(kept) is { } place) here = place;
        }
        catch (JsonException problem) { Session.Report("groceries", "kept_place_failed", problem); }
        hereKnown = true;
        StateHasChanged();
        if (here.Shops is { Length: > 0 }) _ = LoadPrices();
        _ = LoadFront();
        // The shops around someone change with where they are; a permission given before is used without a word.
        if (here.Kind == "near" && DateTimeOffset.UtcNow.ToUnixTimeSeconds() - here.Found > 1800) _ = UseLocation(ask: false);
    }

    // The first answer decides where Groceries opens: at the shop, or on the list for whoever is out shopping, was asked to go, or has no connection.
    private void Settle(bool list)
    {
        if (settled) return;
        settled = true;
        if (list && tab == "shop" && sections[tab].Count == 1) tab = "list";
    }

    private async Task KeepPlace(ShoppingPlace place)
    {
        here = place;
        StateHasChanged();
        await Script("keepPlace", Me, JsonSerializer.Serialize(place));
    }

    // A shop that lists no prices gives its place to the nearest one of its chain that does (30 Dec 2026).
    private async Task UseStandIns()
    {
        if (here.Shops is not { Length: > 0 } near || prices is not { Shops: var priced }) return;
        Shop Now(Shop shop) => priced.Any(entry => entry.Id == shop.Id) ? shop : priced.FirstOrDefault(entry => entry.Chain == shop.Chain) ?? shop;
        var shops = near.Select(Now).ToArray();
        if (shops.SequenceEqual(near)) return;
        await KeepPlace(here with { Shops = shops, Shop = near.FirstOrDefault(shop => shop.Id == here.Shop) is { } chosen ? Now(chosen).Id : here.Shop });
    }

    // Null when the shops were found, else what to tell the person.
    public async Task<string?> UseLocation(bool ask = true)
    {
        FoundPlace found;
        try { found = await Places.FindAsync(ask, lifetime.Token); }
        catch (OperationCanceledException) { return ""; }
        if (found.Problem is { } problem)
            return L[problem switch
            {
                "denied" => "FamilyHub may not use this device's location. Allow it in the device's settings, or type a town.",
                "off" => "Location is switched off on this device. Switch it on, or type a town.",
                _ => "Your location could not be found. Type a town."
            }].Value;
        return await UseShopsNear(new { lat = Math.Round(found.Latitude, 3), lon = Math.Round(found.Longitude, 3) }, "near", "");
    }

    public Task<string?> UseTown(string town) => UseShopsNear(new { place = town }, "town", town);

    private async Task<string?> UseShopsNear(object point, string kind, string town)
    {
        if (Session.Api is not { } api) return L["The shops could not be loaded. Try again."].Value;
        NearResponse answer;
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(30)); // the first time, the server fetches the list of shops
            answer = await api.RequestJsonAsync<NearResponse>(HttpMethod.Post, "/api/groceries/nearby", point, timeout.Token);
        }
        catch (FamilyHubApiException problem) when ((int?)problem.StatusCode == 404) { return L["No shop was found there. Try a town or a postcode."].Value; }
        catch (Exception problem) when (!lifetime.IsCancellationRequested)
        {
            Session.Report("groceries", "nearby_failed", problem);
            return L["The shops could not be loaded. Try again."].Value;
        }
        catch (OperationCanceledException) { return ""; }
        if (answer.Near is not { Length: > 0 } near) return L["No shop was found there. Try a town or a postcode."].Value;
        await KeepPlace(new(kind, town, near, near.Any(shop => shop.Id == here.Shop) ? here.Shop : near[0].Id, DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
        await PlaceChanged();
        return null;
    }

    public async Task UseFamilyShops()
    {
        await KeepPlace(new(Shop: here.Shop));
        await PlaceChanged();
    }

    private async Task PlaceChanged()
    {
        await LoadPrices();
        _ = LoadFront();
        _ = Find(Finding, wait: false);
    }

    public async Task ChooseShop(Shop shop)
    {
        if (shop.Id == Shop?.Id) return;
        await KeepPlace(here with { Shop = shop.Id });
        _ = LoadFront();
        _ = Find(Finding, wait: false);
    }

    // ---- shelves ----

    private async Task<T?> Load<T>(string path) where T : class
    {
        if (Session.Api is not { } api) return null;
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(12));
            return await api.RequestJsonAsync<T>(HttpMethod.Get, path, cancellationToken: timeout.Token, background: true);
        }
        catch (Exception problem) when (!lifetime.IsCancellationRequested)
        {
            Session.Report("groceries", "shop_failed", problem);
            return null;
        }
        catch (OperationCanceledException) { return null; }
    }

    private static bool Fresh(DateTime at) => DateTime.UtcNow - at < TimeSpan.FromMinutes(15);

    public async Task LoadFront()
    {
        if (tab != "shop" || Shop is not { } shop) return;
        if (fronts.TryGetValue(shop.Id, out var kept) && Fresh(kept.At) && !kept.Front.Fetching) return;
        var run = ++frontRun;
        var front = await Load<ShopFront>($"/api/groceries/shop/{Uri.EscapeDataString(shop.Id)}{ShopsQuery}{(ShopsQuery.Length > 0 ? "&" : "?")}liked=1");
        if (front is not null) fronts[shop.Id] = (front, DateTime.UtcNow);
        if (run != frontRun) return;
        FrontFailed = front is null;
        await InvokeAsync(StateHasChanged);
    }

    public AisleGoods? AisleOf(string aisle) => aisleGoods.TryGetValue(AisleKey(aisle), out var kept) ? kept.Goods : null;

    private string AisleKey(string aisle) => $"{Shop?.Id}/{aisle}/{Kinds.GetValueOrDefault(aisle)}";

    // False when it could not be loaded and nothing is there to show.
    public async Task<bool> LoadAisle(string aisle)
    {
        if (Shop is not { } shop) return false;
        var key = AisleKey(aisle);
        if (aisleGoods.TryGetValue(key, out var kept) && Fresh(kept.At) && !kept.Goods.Fetching) return true;
        var kind = Kinds.GetValueOrDefault(aisle);
        var goods = await Load<AisleGoods>($"/api/groceries/shop/{Uri.EscapeDataString(shop.Id)}/aisles/{aisle}{(kind > 0 ? $"?kind={kind}" : "")}");
        if (goods is not null) aisleGoods[key] = (goods, DateTime.UtcNow);
        return goods is not null || kept.Goods is not null;
    }

    public async Task Find(string text, bool wait = true)
    {
        Finding = text;
        var run = ++findRun;
        var typed = text.Trim();
        if (typed.Length == 0 || Shop is not { } shop)
        {
            (Found, FoundFor) = (null, "");
            StateHasChanged();
            return;
        }
        if (wait) await Task.Delay(250);
        if (run != findRun) return;
        var goods = await Load<AisleGoods>($"/api/groceries/shop/{Uri.EscapeDataString(shop.Id)}/search?q={Uri.EscapeDataString(typed)}");
        if (run != findRun) return;
        (Found, FoundFor) = (goods?.Products, typed);
        FrontFailed = goods is null;
        StateHasChanged();
        if (goods is not null) Announce(goods.Products.Length == 0 ? L["Nothing found at {0}", shop.Chain].Value : L["{0} products at {1}", goods.Products.Length, shop.Chain].Value);
    }

    public Task<GoodResponse?> LoadGood(string id) => Load<GoodResponse>($"/api/groceries/products/{Uri.EscapeDataString(id)}{ShopsQuery}{(ShopsQuery.Length > 0 ? "&" : "?")}at={Uri.EscapeDataString(Shop?.Id ?? "")}");

    public Task<FoodFacts?> LoadNutrition(string id) => Load<FoodFacts>($"/api/groceries/products/{Uri.EscapeDataString(id)}/nutrition");

    public Task OpenAisle(string aisle, string opener) => Open(new("aisle", aisle, opener), "gro-shelf-title");

    public Task OpenGood(Good good, string opener) => Open(new("product", good.Id, opener, Good: good), "gro-good-title");

    // What someone typed, "2 l milk" say, as an item of its own.
    public async Task<Item?> AddTyped(string text)
    {
        var (name, amount) = SplitEntry(text);
        var added = await Send((api, token) => api.RequestJsonAsync<ItemResponse>(HttpMethod.Post, "/api/groceries/items", new { name, amount }, token), "The item could not be added. Try again.");
        if (added is not null) Replace(added.Item);
        return added?.Item;
    }

    // ---- how many of a product are on the list ----

    public int CountOf(string product) => wanted.TryGetValue(product, out var count) ? count : items.FirstOrDefault(item => !item.Done && item.Product == product)?.Count ?? 0;

    // Counts on the screen at once. Quick presses go out as one request with the last amount, which the server takes as it is.
    public async Task SetCount(Good good, int count)
    {
        count = Math.Clamp(count, 0, 99);
        wanted[good.Id] = count;
        Announce(count == 0 ? L["{0} is off the list", good.Name].Value : L["{0} on the list: {1}", good.Name, Counted(good, count, Language.Hungarian)].Value);
        if (!sendingCounts.Add(good.Id)) return;
        try
        {
            while (true)
            {
                await Task.Delay(300);
                var sent = wanted[good.Id];
                var answer = await Send((api, token) => api.RequestJsonAsync<CountResponse>(HttpMethod.Put, $"/api/groceries/products/{Uri.EscapeDataString(good.Id)}", new { count = sent }, token),
                    "The list could not be changed. Try again.", gone: "This product is no longer sold at your shops.");
                if (answer is not null)
                {
                    ticksSent++; // an answer asked for before this one shows the list as it was
                    items = [.. items.Where(item => item.Done || item.Product != good.Id && item.Id != answer.Item?.Id), .. answer.Item is { } item ? [item] : Array.Empty<Item>()];
                    if (wanted[good.Id] != sent) continue;
                    revision = null;
                    _ = LoadPrices();
                }
                break;
            }
        }
        finally
        {
            sendingCounts.Remove(good.Id);
            wanted.Remove(good.Id);
        }
        StateHasChanged();
    }
}
