using System.Globalization;
using System.Text.Json.Serialization;

namespace FamilyHub.App.Components;

// Shop prices on the shopping list (23 Dec 2026). The server (music_web/grocery_prices.py) matches items with products,
// works out what each costs at the family's shops and where the whole list is cheapest; the app shows it.
public static class GroceryPriceModels
{
    public sealed record Shop(string Id, string Chain, string City, string Address, bool Ready);

    public sealed record Offer(
        int Cost, string Product, string Name, [property: JsonPropertyName("unit_price")] double UnitPrice, string Unit, string? For);

    public sealed record ShopTotal(string Shop, int Total, string[] Missing);
    public sealed record Pair(string[] Shops, int Total, int Saves, string[] Missing, string[] Second);

    public sealed record PricesResponse(
        long Revision, Shop[] Shops, bool Fetching, bool Failed, long? Updated,
        Dictionary<string, Dictionary<string, Offer>> Items, ShopTotal[] Totals, Pair? Pair);

    public sealed record ShopsResponse(Shop[] Chosen, Shop[]? Found);

    public sealed record GroupLabel(string En, string Hu);
    public sealed record GroupOption(int Group, GroupLabel Label, int? Cost, [property: JsonPropertyName("unit_price")] double? UnitPrice, string? Unit);
    public sealed record ProductOption(string Product, string Name, string Shop, int Cost, [property: JsonPropertyName("unit_price")] double UnitPrice, string Unit);
    public sealed record ProductsResponse(string Selected, GroupOption[] Groups, ProductOption[] Products);

    // A second shop is worth suggesting first from this saving; smaller ones still show under Where to shop.
    public const int WorthASecondShop = 200;

    // "1 169 Ft": Hungarian grouping in both languages, and the amount never breaks across lines.
    public static string Forints(double value) => Math.Round(value).ToString("#,0", Grouped) + "\u00a0Ft";

    private static readonly NumberFormatInfo Grouped = new() { NumberGroupSeparator = "\u00a0", NumberGroupSizes = [3] };

    public static string UnitPrice(double? value, string? unit) => value is { } price && unit is { Length: > 0 } ? $"{Forints(price)}/{unit}" : "";

    // The shop an item is bought at when the list is sorted for these shops: the cheapest of them, the first one on a tie.
    public static string? BuyAt(IReadOnlyDictionary<string, Offer>? offers, IReadOnlyList<string> shops) =>
        offers is null ? null : shops.Where(offers.ContainsKey).MinBy(shop => offers[shop].Cost);
}
