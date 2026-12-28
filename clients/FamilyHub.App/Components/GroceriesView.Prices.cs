using FamilyHub.Client.Core;
using static FamilyHub.App.Components.GroceryModels;
using static FamilyHub.App.Components.GroceryPriceModels;
using static FamilyHub.App.Components.GroceryShopModels;

namespace FamilyHub.App.Components;

// Prices the family enters, loyalty cards and barcodes (28 Dec 2026).
public partial class GroceriesView
{
    public LoyaltyCard[]? Cards { get; private set; }

    public Task OpenCards() => Open(new("cards", "", "gro-place"), "gro-cards-title");

    public async Task LoadCards()
    {
        if (await Load<CardsResponse>("/api/groceries/cards") is { } answer) Cards = answer.Cards;
        StateHasChanged();
    }

    // The switch moves at once and goes back when the server did not take it.
    public async Task ChooseCard(LoyaltyCard card, bool on)
    {
        if (Cards is not { } before) return;
        Cards = [.. before.Select(entry => entry.Id == card.Id ? entry with { On = on } : entry)];
        StateHasChanged();
        var cards = Cards.Where(entry => entry.On).Select(entry => entry.Id).ToArray();
        if (await Send((api, token) => api.RequestJsonAsync<CardsResponse>(HttpMethod.Put, "/api/groceries/cards", new { cards }, token), "The card could not be saved. Try again.") is null)
            Cards = [.. Cards.Select(entry => entry.Id == card.Id ? card : entry)];
        else await PricesMoved();
        StateHasChanged();
    }

    // null when it was saved, else what to tell the person in the sheet.
    public async Task<string?> EnterPrice(string product, string shop, int price, string per, int? grams)
    {
        var answer = await Send((api, token) => api.RequestJsonAsync<RevisionResponse>(HttpMethod.Put, $"/api/groceries/products/{Uri.EscapeDataString(product)}/price", new { shop, price, per, grams }, token), null);
        if (answer is null) return L["The price could not be saved. Try again."].Value;
        await PricesMoved();
        return null;
    }

    public async Task<string?> ForgetPrice(string product, string shop)
    {
        var answer = await Send((api, token) => api.RequestJsonAsync<RevisionResponse>(HttpMethod.Delete, $"/api/groceries/products/{Uri.EscapeDataString(product)}/price?shop={Uri.EscapeDataString(shop)}", null, token), null);
        if (answer is null) return L["The price could not be removed. Try again."].Value;
        await PricesMoved();
        return null;
    }

    // One of the family's favourites, or a product someone saw at a shop that does not list it. False when the server did not take it.
    public async Task<bool> Switch(string product, string what, bool on, string shop = "")
    {
        var answer = await Send((api, token) => api.RequestJsonAsync<SwitchResponse>(HttpMethod.Put, $"/api/groceries/products/{Uri.EscapeDataString(product)}/{what}{(shop.Length > 0 ? $"?shop={Uri.EscapeDataString(shop)}" : "")}", new { on }, token),
            what == "liked" ? "The favourites could not be changed. Try again." : "That could not be saved. Try again.", gone: "This product is no longer sold at your shops.", full: what == "liked" ? "The favourites are full. Remove one first." : "That could not be saved. Try again.");
        if (answer is null) return false;
        fronts.Clear();
        aisleGoods.Clear();
        _ = Find(Finding, wait: false);
        _ = LoadFront();
        return true;
    }

    // Shelves, search results and the list were priced before the change.
    private async Task PricesMoved()
    {
        fronts.Clear();
        aisleGoods.Clear();
        revision = null;
        _ = Find(Finding, wait: false);
        await LoadPrices();
        _ = LoadFront();
    }

    // Null when the server could not be asked.
    public Task<CodeResponse?> LookUp(string code) => Load<CodeResponse>($"/api/groceries/barcodes/{Uri.EscapeDataString(code)}");

    public Task<CodeResponse?> NameCode(string code, string name) =>
        Send((api, token) => api.RequestJsonAsync<CodeResponse>(HttpMethod.Put, $"/api/groceries/barcodes/{Uri.EscapeDataString(code)}", new { name }, token), null);
}
