using System.Globalization;
using System.Text.Json.Serialization;
using static FamilyHub.App.Components.GroceryPriceModels;

namespace FamilyHub.App.Components;

// The Shop screen (27 Dec 2026): a branch's shelves, a product's page and where the person shops. The server
// (music_web/grocery_shop_routes.py) chooses what stands on a shelf; the app shows it and sends how many of a product are wanted.
public static class GroceryShopModels
{
    // Price is for one press of +: a pack, or Step grams of something sold by weight; null when nobody knows it. Was is the price
    // before an offer, With the loyalty card it takes, Until its last day, Seen when it was last read or entered (Family: by one of us).
    public sealed record Good(
        string Id, string Name, int? Price, int? Was, [property: JsonPropertyName("unit_price")] double? UnitPrice, string Unit, int Step, string Size, bool Picture,
        string? Shelf = null, GroupLabel? Label = null, string? With = null, string? Until = null, long? Seen = null, bool Family = false, string? At = null); // At: the other shop the price is from

    public sealed record Shelf(string Id, int Count, Good[] Products);
    public sealed record AisleTile(string Id, string? Picture);
    public sealed record ShopFront(Shop Shop, bool Fetching, bool Failed, AisleTile[] Aisles, Shelf[] Shelves);
    public sealed record Kind(int Id, GroupLabel Label);
    public sealed record AisleGoods(Shop Shop, bool Fetching, bool Failed, Good[] Products, Kind[]? Kinds = null);
    public sealed record GoodOffer(string Shop, int? Price, int? Was = null, string? Unit = null, string? With = null, string? Until = null, long? Seen = null, bool Family = false, bool Sold = false); // Sold: one of us saw it there
    public sealed record OnlinePrice(string Chain, int Price, int? Was = null, long? Seen = null);
    // Per "kg": the offers are for a kilo. Online: the price at a shop the family does not go to.
    public sealed record GoodResponse(Good Product, GoodOffer[] Offers, string? Per = null, OnlinePrice? Online = null, bool Liked = false);
    public sealed record SwitchResponse(bool On);
    public sealed record LoyaltyCard(string Id, string Chain, bool On);
    public sealed record CardsResponse(LoyaltyCard[] Cards);
    public sealed record CodeResponse(Good? Product, bool Scales = false); // Scales: a shop printed the code for one weighed bag
    public sealed record CountResponse(long Revision, GroceryModels.Item? Item);
    public sealed record NearResponse(Shop[]? Near);

    // Figures for 100 g or ml. Source is "label" or "typical", Pack the grams or ml in one pack.
    public sealed record FoodFacts(string? Source, string? Per = null, Dictionary<string, double?>? Values = null, int? Pack = null);

    // Where this device shops: the family's shops, those around it, or those in a town. Shop is the one whose shelves are shown.
    public sealed record ShoppingPlace(string Kind = "family", string Town = "", Shop[]? Shops = null, string Shop = "", long Found = 0);

    public static readonly (string Id, string Label)[] Shelves =
    [
        ("liked-offers", "Favourites on offer"), ("liked", "Favourites"), ("usual", "Usual items"), ("basics", "Basics"), ("offers", "On offer"), ("fruit", "Fruit"), ("vegetables", "Vegetables"), ("dairy", "Dairy and eggs"), ("bakery", "Bakery"),
        ("meat", "Meat and fish"), ("pantry", "Pantry"), ("frozen", "Frozen"), ("snacks", "Sweets and snacks"), ("drinks", "Drinks"), ("household", "Household"), ("care", "Body care"), ("baby", "Baby")
    ];

    // "with Lidl Plus", "until 31 December", "seen 28 December": what a price depends on.
    public static string PriceNote(Microsoft.Extensions.Localization.IStringLocalizer words, bool hungarian, string? with, string? until, long? seen, bool family)
    {
        string Named(DateTime day) => day.ToString("M", GroceryModels.Words(hungarian)).TrimEnd('.');
        var parts = new List<string>();
        if (with is not null) parts.Add(words["with {0}", with].Value);
        if (DateTime.TryParseExact(until, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var last)) parts.Add(words["until {0}", Named(last)].Value);
        if (seen is { } at) parts.Add(words[family ? "entered on {0}" : "seen on {0}", Named(DateTimeOffset.FromUnixTimeSeconds(at).LocalDateTime)].Value);
        return string.Join(", ", parts);
    }

    public static string ShelfLabel(string id) => Shelves.FirstOrDefault(shelf => shelf.Id == id).Label ?? "Shop";

    // "1.5 kg", or "1,5 kg" in Hungarian, and "10 pcs" for "10 db".
    public static string Measure(string size, bool hungarian) => hungarian ? size.Replace('.', ',') : size.EndsWith(" db", StringComparison.Ordinal) ? size[..^2] + "pcs" : size;

    // How much so many presses of + are: "3", or "1.5 kg" for something sold by weight.
    public static string Counted(Good good, int count, bool hungarian)
    {
        if (good.Step == 0) return count.ToString(CultureInfo.InvariantCulture);
        var grams = count * good.Step;
        return Measure(grams >= 1000 ? (grams / 1000.0).ToString("0.##", CultureInfo.InvariantCulture) + "\u00a0kg" : grams + "\u00a0g", hungarian);
    }

    // To the nearest 50 metres, then tenths of a kilometre: the position is a rough one.
    public static string Distance(double metres, bool hungarian) => Measure(metres < 975
        ? Math.Max(50, Math.Round(metres / 50) * 50).ToString("0", CultureInfo.InvariantCulture) + "\u00a0m"
        : (metres / 1000).ToString(metres < 9950 ? "0.0" : "0", CultureInfo.InvariantCulture) + "\u00a0km", hungarian);

    public static string Named(GroupLabel label, bool hungarian)
    {
        var text = hungarian ? label.Hu : label.En;
        return text.Length == 0 ? text : char.ToUpper(text[0], CultureInfo.InvariantCulture) + text[1..];
    }
}
