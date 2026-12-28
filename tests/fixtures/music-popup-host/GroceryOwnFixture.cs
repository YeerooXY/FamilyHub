using System.Net;
using System.Text.Json.Nodes;

namespace MusicPopupHost;

// Loyalty cards, prices the family enters and barcodes for tests/grocery_own.cjs (28 Dec 2026), as in music_web/grocery_own_routes.py.
public static partial class GroceriesFixture
{
    // Fruit and vegetables that no shop lists: found by a search, without a price until someone enters one.
    static readonly Thing Sweet = new("fresh-1003", "vegetables", 1003, "Sweet potatoes", "Sweet potatoes", 0, null, null, "kg", 500, "", false, "produce");
    static readonly Dictionary<string, string> Codes = new() { ["5991234567894"] = "p-milk", ["5000112637922"] = "p-soap" };
    static readonly List<Thing> Named = [];
    static readonly Dictionary<(string Product, string Chain), int> Entered = [];
    static readonly HashSet<string> CardsOn = [];
    static readonly (string Id, string Chain)[] AllCards = [("Lidl Plus", "Lidl"), ("PENNY Kártya", "Penny"), ("Clubcard", "Tesco")];

    static readonly List<string> Liked = [];
    static readonly HashSet<(string Product, string Chain)> SoldAt = [];

    // What the family likes, and what of it costs less: butter, wherever the family shops.
    static object[] LikedShelves(string shop)
    {
        var liked = Liked.Select(id => ThingOf(id)!).ToArray();
        var reduced = liked.Where(thing => thing.Was is not null).ToArray();
        object Shelf(string id, Thing[] things) => new { id, count = things.Length, products = things.Select(thing => Card(thing, shop)).ToArray() };
        return [.. reduced.Length > 0 ? [Shelf("liked-offers", reduced)] : Array.Empty<object>(), .. liked.Length > 0 ? [Shelf("liked", liked)] : Array.Empty<object>()];
    }

    static void ResetOwn()
    {
        Liked.Clear(); SoldAt.Clear(); Named.Clear(); Entered.Clear(); CardsOn.Clear();
    }

    static Thing? ThingOf(string id) => Things.Concat(Named).Append(Sweet).Append(Serrano).FirstOrDefault(thing => thing.Id == id);

    static bool Fresh(Thing thing) => thing.Shelf is "fruit" or "vegetables";

    static string? CardFor(Thing thing, string shop) => thing.Id == "p-ham" && shop.StartsWith("lidl", StringComparison.Ordinal) && CardsOn.Contains("Lidl Plus") && !Entered.ContainsKey((thing.Id, "lidl")) ? "Lidl Plus" : null;

    static object Row(Thing thing, string shop)
    {
        if (PriceAt(thing, shop) is not { } price) return new { shop, price = (int?)null, sold = SoldAt.Contains((thing.Id, shop.Split('-')[0])) };
        var kilo = Fresh(thing) && thing.Step > 0;
        var card = CardFor(thing, shop);
        return new Dictionary<string, object?>
        {
            ["shop"] = shop, ["price"] = kilo ? price * 1000 / thing.Step : price, ["was"] = card is null ? thing.Was : thing.Price, ["unit"] = "", ["with"] = card, ["until"] = card is null ? null : "2026-12-31",
            ["seen"] = Entered.ContainsKey((thing.Id, shop.Split('-')[0])) ? DateTimeOffset.UtcNow.ToUnixTimeSeconds() : null, ["family"] = Entered.ContainsKey((thing.Id, shop.Split('-')[0]))
        };
    }

    static HttpResponseMessage? OwnReply(HttpRequestMessage request, string path, JsonObject? body)
    {
        object Cards() => AllCards.Select(card => new { id = card.Id, chain = card.Chain, on = CardsOn.Contains(card.Id) }).ToArray();
        if (path == "/api/groceries/cards")
        {
            if (request.Method != HttpMethod.Put) return Json(new { cards = Cards() });
            CardsOn.Clear();
            foreach (var card in body!["cards"]!.AsArray()) CardsOn.Add((string)card!);
            return Json(new { revision = ++revision, cards = Cards() });
        }
        if (path.StartsWith("/api/groceries/barcodes/", StringComparison.Ordinal))
        {
            var code = path["/api/groceries/barcodes/".Length..];
            if (request.Method == HttpMethod.Put)
            {
                var name = (string)body!["name"]!;
                Named.Add(new(code, "pantry", 1999, name, name, 0, null, null, "", 0, "", false));
                Codes[code] = code;
            }
            if (Codes.TryGetValue(code, out var id) && ThingOf(id) is { } thing) return Json(new { product = Card(thing, "lidl-1") });
            return Json(new { product = (object?)null, scales = code.StartsWith('2') });
        }
        if (request.Method == HttpMethod.Put && path.StartsWith("/api/groceries/products/", StringComparison.Ordinal) && path.Split('/')[^1] is "liked" or "sold")
        {
            var (id, on) = (path.Split('/')[^2], (bool)body!["on"]!);
            if (id == "p-soap") return Json(new { error = "no" }, HttpStatusCode.InternalServerError);
            if (path.EndsWith("liked", StringComparison.Ordinal)) { Liked.Remove(id); if (on) Liked.Insert(0, id); }
            else
            {
                var key = (id, System.Web.HttpUtility.ParseQueryString(request.RequestUri!.Query)["shop"]!.Split('-')[0]);
                if (on) SoldAt.Add(key); else SoldAt.Remove(key);
            }
            return Json(new { on });
        }
        if (path.EndsWith("/price", StringComparison.Ordinal) && path.StartsWith("/api/groceries/products/", StringComparison.Ordinal))
        {
            var thing = ThingOf(path.Split('/')[^2])!;
            if (request.Method == HttpMethod.Delete) Entered.Remove((thing.Id, System.Web.HttpUtility.ParseQueryString(request.RequestUri!.Query)["shop"]!.Split('-')[0]));
            else
            {
                var price = (int)body!["price"]!;
                if (price == 13) return Json(new { error = "no" }, HttpStatusCode.InternalServerError);
                if ((string)body["per"]! == "pack") price = price * 1000 / (int)body["grams"]!;
                Entered[(thing.Id, ((string)body["shop"]!).Split('-')[0])] = Fresh(thing) && thing.Step > 0 ? price * thing.Step / 1000 : price;
            }
            return Json(new { revision = ++revision });
        }
        return null;
    }
}
