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

    static void ResetOwn()
    {
        Named.Clear(); Entered.Clear(); CardsOn.Clear();
    }

    static Thing? ThingOf(string id) => Things.Concat(Named).Append(Sweet).Append(Serrano).FirstOrDefault(thing => thing.Id == id);

    static bool Fresh(Thing thing) => thing.Shelf is "fruit" or "vegetables";

    static string? CardFor(Thing thing, string shop) => thing.Id == "p-ham" && shop.StartsWith("lidl", StringComparison.Ordinal) && CardsOn.Contains("Lidl Plus") && !Entered.ContainsKey((thing.Id, "lidl")) ? "Lidl Plus" : null;

    static object Row(Thing thing, string shop)
    {
        if (PriceAt(thing, shop) is not { } price) return new { shop, price = (int?)null };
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
