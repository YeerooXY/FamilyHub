using System.Net;
using System.Text.Json.Nodes;

namespace MusicPopupHost;

// Shop prices for tests/grocery_prices.cjs (23 Dec 2026): three shops, a few priced items, and the same answers as
// music_web/grocery_price_routes.py. No shop is chosen after a reset.
public static partial class GroceriesFixture
{
    sealed record Branch(string Id, string Chain, string Address);

    static readonly Branch[] Branches =
    [
        new("lidl-1", "Lidl", "Első utca 1."), new("penny-1", "Penny", "Második utca 2."), new("spar-1", "Spar", "Első utca 3."),
        new("spar-2", "Spar", "Hosszabbnevű Harmadik Ferenc tér 14-16. fszt. 2.")
    ];
    static readonly Dictionary<string, Dictionary<string, int>> Costs = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Bananas"] = new() { ["lidl"] = 359, ["penny"] = 449, ["spar"] = 629 },
        ["Tomatoes"] = new() { ["lidl"] = 250, ["penny"] = 450, ["spar"] = 373 },
        ["Milk"] = new() { ["lidl"] = 590, ["penny"] = 590, ["spar"] = 590 },
        ["Pork chops"] = new() { ["lidl"] = 1535, ["penny"] = 1169, ["spar"] = 1565 },
        ["Bread"] = new() { ["lidl"] = 159, ["penny"] = 379 },
        ["Eggs"] = new() { ["lidl"] = 499, ["penny"] = 749, ["spar"] = 529 },
        // The recipes' own things. Paprika has no price anywhere.
        ["Chicken thighs"] = new() { ["lidl"] = 1099, ["penny"] = 699 },
        ["Onions"] = new() { ["lidl"] = 28, ["penny"] = 60 },
        ["Sour cream"] = new() { ["lidl"] = 149, ["penny"] = 199 },
        ["Flour"] = new() { ["lidl"] = 199, ["penny"] = 189 },
        ["Potatoes"] = new() { ["lidl"] = 299, ["penny"] = 399 },
        ["Minced beef"] = new() { ["lidl"] = 1699, ["penny"] = 1899 },
        ["Spaghetti"] = new() { ["lidl"] = 349, ["penny"] = 299 },
        ["Beef shin"] = new() { ["lidl"] = 2990 },
        ["Green peppers"] = new() { ["lidl"] = 1080, ["penny"] = 1190 },
        ["Smoked sausage"] = new() { ["lidl"] = 1290, ["penny"] = 990 }
    };
    static readonly List<string> Shops = [];
    static readonly Dictionary<string, string> Choices = new(StringComparer.OrdinalIgnoreCase);

    static void ResetPrices() { Shops.Clear(); Choices.Clear(); }

    // Penny is closed today in the recipe tests, so its prices are a day older.
    static object View(Branch shop) => new { id = shop.Id, chain = shop.Chain, city = "1000 Budapest", address = shop.Address, ready = true, updated = shop.Chain == "Penny" && Recipes.Count > 1 ? 1797913600 : 1798000000, empty = false };

    // The branches of this request: those near the person, or the family's.
    static IReadOnlyList<string> Looked => asked.Length > 0 ? asked : Shops;

    static object[] Chosen() => Looked.Select(id => View(Branches.First(shop => shop.Id == id))).ToArray();

    static object Offer(string chain, int cost) => new Dictionary<string, object?>
    {
        ["cost"] = cost, ["product"] = chain + "-product", ["name"] = chain + " own brand", ["unit_price"] = cost, ["unit"] = "kg", ["for"] = null
    };

    static Dictionary<string, int> CostsOf(JsonObject item)
    {
        var name = (string)item["name"]!;
        var choice = Choices.GetValueOrDefault(name, "");
        if (choice == "none" || !Costs.TryGetValue(name, out var costs)) return [];
        return Looked.Where(id => costs.ContainsKey(id.Split('-')[0]) && (choice is "" or "group" || choice == id.Split('-')[0] + "-product")).ToDictionary(id => id, id => costs[id.Split('-')[0]]);
    }

    // What rows of {id, name, done} cost, where all of them are cheapest, and the best pair of shops.
    static JsonObject Priced(IReadOnlyCollection<JsonObject> rows)
    {
        var open = rows.Where(item => !(bool)item["done"]!).ToDictionary(item => (string)item["id"]!, CostsOf).Where(entry => entry.Value.Count > 0).ToDictionary();
        var totals = Looked.Select(shop => new { shop, total = open.Values.Sum(costs => costs.GetValueOrDefault(shop)), missing = open.Where(entry => !entry.Value.ContainsKey(shop)).Select(entry => entry.Key).ToArray() })
            .OrderBy(entry => entry.missing.Length).ThenBy(entry => entry.total).ToArray();
        object? pair = null;
        if (Looked.Contains("lidl-1") && Looked.Contains("penny-1") && open.Count > 0)
        {
            var second = open.Where(entry => entry.Value.GetValueOrDefault("penny-1", 99999) < entry.Value.GetValueOrDefault("lidl-1", 99999)).Select(entry => entry.Key).ToArray();
            var total = open.Values.Sum(costs => costs.Values.Min());
            if (second.Length > 0) pair = new { shops = new[] { "lidl-1", "penny-1" }, total, saves = totals[0].total - total, missing = Array.Empty<string>(), second };
        }
        return System.Text.Json.JsonSerializer.SerializeToNode(new
        {
            shops = Chosen(), fetching = false, failed = false, updated = 1797913600,
            items = rows.Select(item => (Id: (string)item["id"]!, Costs: CostsOf(item))).Where(entry => entry.Costs.Count > 0)
                .ToDictionary(entry => entry.Id, entry => entry.Costs.ToDictionary(cost => cost.Key, cost => Offer(cost.Key.Split('-')[0], cost.Value))),
            totals = open.Count > 0 && Looked.Count > 0 ? totals : [], pair
        })!.AsObject();
    }

    static HttpResponseMessage? PriceReply(HttpRequestMessage request, string path, JsonObject? body)
    {
        var query = System.Web.HttpUtility.ParseQueryString(request.RequestUri!.Query)["q"] ?? "";
        if (path == "/api/groceries/prices")
        {
            var answer = Priced(Items);
            answer["revision"] = revision;
            return Json(answer);
        }
        if (path == "/api/groceries/shops")
        {
            if (request.Method == HttpMethod.Put)
            {
                Shops.Clear();
                Shops.AddRange(body!["ids"]!.AsArray().Select(id => (string)id!));
                return Json(new { revision = ++revision, chosen = Chosen() });
            }
            return Json(new { chosen = Chosen(), found = Branches.Where(shop => $"{shop.Chain} {shop.Address}".Contains(query, StringComparison.OrdinalIgnoreCase)).Select(View).ToArray() });
        }
        if (!path.StartsWith("/api/groceries/items/", StringComparison.Ordinal) || !path.Contains("/product", StringComparison.Ordinal)) return null;
        var item = Items.FirstOrDefault(entry => (string)entry["id"]! == path.Split('/')[4]);
        if (item is null) return Json(new { error = "This item is no longer on the list." }, HttpStatusCode.NotFound);
        var name = (string)item["name"]!;
        if (request.Method == HttpMethod.Put)
        {
            Choices[name] = (string?)body!["product"] ?? (body["group"] is null ? "none" : "group");
            return Json(new { revision = ++revision });
        }
        var known = Costs.GetValueOrDefault(name) is { } all && Shops.Count > 0 ? Shops.Where(id => all.ContainsKey(id.Split('-')[0])).Select(id => (Id: id, Cost: all[id.Split('-')[0]])).OrderBy(entry => entry.Cost).ToArray() : [];
        if (query.Length > 0 && !name.Contains(query, StringComparison.OrdinalIgnoreCase)) known = [];
        var choice = Choices.GetValueOrDefault(name, known.Length > 0 ? "group" : "none");
        return Json(new
        {
            selected = choice switch { "group" => "group:1", "none" => "none", _ => "product:" + choice },
            groups = known.Length == 0 ? [] : new[] { new { group = 1, label = new { en = name.ToLowerInvariant(), hu = name.ToLowerInvariant() }, cost = known[0].Cost, unit_price = known[0].Cost, unit = "kg" } },
            products = known.Select(entry => new { product = entry.Id.Split('-')[0] + "-product", name = entry.Id.Split('-')[0] + " own brand, a long product name 2,8% 450 g", shop = entry.Id, cost = entry.Cost, unit_price = entry.Cost, unit = "kg" }).ToArray()
        });
    }
}
