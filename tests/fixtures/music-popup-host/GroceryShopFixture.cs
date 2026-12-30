using System.Net;
using System.Text.Json.Nodes;
using FamilyHub.App.Services;

namespace MusicPopupHost;

/// <summary>Where the test device is: found at once, or refused.</summary>
public sealed class PlaceFixture : IPlaceFinder
{
    public static volatile string State = "here";

    public async Task<FoundPlace> FindAsync(bool ask, CancellationToken cancellationToken = default)
    {
        await Task.Delay(150, cancellationToken);
        return State == "here" ? new(47.5, 19.05) : new(0, 0, State);
    }
}

// The Shop screen for tests/grocery_shop.cjs (27 Dec 2026): invented products at three shops, with the same answers as
// music_web/grocery_shop_routes.py. GROCERY_LIVE names a server to ask instead, to look at the screen with real products.
public static partial class GroceriesFixture
{
    sealed record Thing(string Id, string Shelf, int Kind, string Name, string List, int Price, int? Was, double? UnitPrice, string Unit, int Step, string Size, bool Picture = true, string Aisle = "pantry");

    static readonly Thing[] Things =
    [
        new("p-banana", "fruit", 31, "Bananas", "Bananas (2)", 350, null, 699, "kg", 500, "500 g", Aisle: "produce"),
        new("p-apple", "fruit", 28, "Red apples", "Red apples", 160, null, 319, "kg", 500, "500 g", Aisle: "produce"),
        new("p-lemon", "fruit", 32, "Lemons", "Lemons 500 g", 599, 799, 1198, "kg", 0, "500 g", Aisle: "produce"),
        new("p-tomato", "vegetables", 34, "Tomatoes on the vine", "Tomatoes on the vine", 373, null, 745, "kg", 500, "500 g", Aisle: "produce"),
        new("p-milk", "dairy", 1, "Fresh milk 2.8%", "Fresh milk 2.8% 1 l", 295, null, null, "l", 0, "1 l", Aisle: "dairy"),
        new("p-butter", "dairy", 12, "Butter", "Butter 250 g", 989, 1399, 3956, "kg", 0, "250 g", Aisle: "dairy"),
        new("p-cream", "dairy", 6, "Sour cream with a long name that needs more than two lines on a narrow card, 12%", "Sour cream 12% 330 g", 289, null, 875.8, "kg", 0, "330 g", false, "dairy"),
        new("p-bread", "bakery", 46, "White bread", "White bread 500 g", 499, null, 998, "kg", 0, "500 g", Aisle: "bakery"),
        new("p-ham", "meat", 27, "Sliced ham", "Sliced ham", 419, null, 4190, "kg", 100, "100 g", Aisle: "meat"),
        .. Enumerable.Range(1, 16).Select(n => new Thing($"p-pasta-{n}", "pantry", n % 2 == 0 ? 50 : 95, n % 2 == 0 ? $"Spaghetti {n}" : $"Rice {n}", $"Pantry {n} 500 g", 300 + 10 * n, null, 600 + 20 * n, "kg", 0, "500 g")),
        new("p-soap", "care", 139, "Soap", "Soap 90 g", 329, null, 3655.6, "kg", 0, "90 g", Aisle: "household")
    ];
    // No shop here lists it; its price and photo are another shop's.
    static readonly Thing Serrano = new("p-serrano", "meat", 1102, "Serrano ham", "Serrano ham 80 g", 1569, null, 19613, "kg", 0, "80 g", Aisle: "meat");
    static readonly string[] ShelfOrder = ["fruit", "vegetables", "dairy", "bakery", "meat", "pantry", "care"];
    static readonly (string Id, int Metres)[] Near = [("lidl-1", 350), ("spar-1", 900), ("penny-1", 1800)];
    static readonly Dictionary<string, (string Product, int Count)> Meant = new(StringComparer.OrdinalIgnoreCase);
    static readonly HttpClient Live = new() { Timeout = TimeSpan.FromSeconds(60) };
    static string[] asked = [];
    static int partly;
    static bool standIn; // the nearest Spar lists nothing, so the server answers with another one

    public static int Counts; // how many changes of an amount reached the server

    // Penny asks a little more for everything, and Spar has no meat.
    static int? PriceAt(Thing thing, string shop) => Entered.TryGetValue((thing.Id, shop.Split('-')[0]), out var entered) ? entered : thing.Price == 0 || thing == Serrano ? null
        : CardFor(thing, shop) is not null ? 299 : shop.StartsWith("spar", StringComparison.Ordinal) && thing.Shelf == "meat" ? null : thing.Price + (shop.StartsWith("penny", StringComparison.Ordinal) ? 40 : 0);

    static object Card(Thing thing, string shop) => new Dictionary<string, object?>
    {
        ["id"] = thing.Id, ["name"] = thing.Name, ["price"] = PriceAt(thing, shop) ?? (thing.Price == 0 ? null : thing.Price), ["was"] = CardFor(thing, shop) is null ? thing.Was : thing.Price, ["with"] = CardFor(thing, shop), ["unit_price"] = thing.UnitPrice, ["unit"] = thing.Unit,
        ["step"] = thing.Step, ["size"] = thing.Size, ["picture"] = thing.Picture, ["shelf"] = thing.Shelf, ["at"] = thing == Serrano && PriceAt(thing, shop) is null ? "Auchan" : null, ["label"] = new { en = thing.Shelf, hu = thing.Shelf }
    };

    static void ResetShop(string state)
    {
        Meant.Clear(); asked = []; Counts = 0;
        ResetOwn();
        partly = state == "reading" ? 2 : 0;
        standIn = state == "stand-in";
        if (state is "shops" or "reading") Shops.AddRange(["lidl-1", "spar-1", "penny-1"]);
    }

    static string Amount(Thing thing, int count) => thing.Step == 0 ? count > 1 ? $"{count}" : ""
        : count * thing.Step >= 1000 ? $"{(count * thing.Step / 1000.0).ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)} kg" : $"{count * thing.Step} g";

    // An item put on the list from the Shop screen says which product it is.
    static JsonObject Marked(JsonObject item)
    {
        var copy = (JsonObject)item.DeepClone();
        if (Meant.TryGetValue((string)item["name"]!, out var meant))
            (copy["product"], copy["count"], copy["picture"]) = (meant.Product, meant.Count, ThingOf(meant.Product)!.Picture);
        return copy;
    }

    static async Task<HttpResponseMessage?> LiveReply(HttpRequestMessage request, CancellationToken token)
    {
        if (Environment.GetEnvironmentVariable("GROCERY_LIVE") is not { Length: > 0 } server) return null;
        using var copy = new HttpRequestMessage(request.Method, server + request.RequestUri!.PathAndQuery);
        if (request.Content is not null) copy.Content = new ByteArrayContent(await request.Content.ReadAsByteArrayAsync(token)) { Headers = { { "Content-Type", "application/json" } } };
        // The app refuses an answer that names another server, so the answer is handed on without its request.
        using var answer = await Live.SendAsync(copy, token);
        var type = answer.Content.Headers.ContentType?.MediaType ?? "application/json";
        return new(answer.StatusCode) { Content = new ByteArrayContent(await answer.Content.ReadAsByteArrayAsync(token)) { Headers = { { "Content-Type", type } } } };
    }

    static HttpResponseMessage? ShopReply(HttpRequestMessage request, string path, JsonObject? body)
    {
        var query = System.Web.HttpUtility.ParseQueryString(request.RequestUri!.Query);
        asked = query["shops"]?.Split(',').Select(id => standIn && id == "spar-1" ? "spar-2" : id).ToArray() ?? [];
        if (path == "/api/groceries/nearby")
        {
            if ((string?)body!["place"] == "Nowhere") return Json(new { error = "No shop was found there. Try a town or a postcode." }, HttpStatusCode.NotFound);
            var near = body["place"] is null ? Near : [("spar-2", 200), ("lidl-1", 4200)];
            return Json(new
            {
                near = near.Select(entry =>
                {
                    var view = (JsonObject)System.Text.Json.JsonSerializer.SerializeToNode(View(Branches.First(shop => shop.Id == entry.Item1)))!;
                    view["distance"] = entry.Item2;
                    return view;
                }).ToArray()
            });
        }
        if (OwnReply(request, path, body) is { } own) return own;
        if (path.StartsWith("/api/groceries/shop/", StringComparison.Ordinal))
        {
            var parts = path["/api/groceries/shop/".Length..].Split('/');
            var branch = Branches.First(shop => shop.Id == parts[0]);
            var sold = Things.Append(Sweet).Append(Serrano).Where(thing => PriceAt(thing, branch.Id) is not null).ToArray();
            object Cards(IEnumerable<Thing> things) => things.Select(thing => Card(thing, branch.Id)).ToArray();
            if (parts is [_, "search"])
            {
                var words = (query["q"] ?? "").ToLowerInvariant();
                return Json(new { shop = View(branch), fetching = false, failed = false, products = Cards(sold.Concat(new[] { Sweet, Serrano }.Where(thing => PriceAt(thing, branch.Id) is null)).Where(thing => thing.Name.Contains(words, StringComparison.OrdinalIgnoreCase))) });
            }
            if (parts is [_, "aisles", var aisle])
            {
                var here = aisle == "offers" ? sold.Where(thing => thing.Was is not null).ToArray() : sold.Concat(SoldAt.Contains((Serrano.Id, branch.Id.Split('-')[0])) ? [Serrano] : []).Where(thing => thing.Shelf == aisle).Distinct().ToArray();
                var kind = int.TryParse(query["kind"], out var number) ? number : 0;
                return Json(new
                {
                    shop = View(branch), fetching = false, failed = false, products = Cards(here.Where(thing => kind == 0 || thing.Kind == kind)),
                    kinds = aisle == "offers" ? [] : here.Select(thing => thing.Kind).Distinct().Select(id => new { id, label = new { en = $"kind {id}", hu = $"fajta {id}" } }).ToArray()
                });
            }
            // A shop that is read for the first time: nothing, then one shelf, then all of it.
            var reading = partly > 0 && partly-- > 0;
            var ready = reading && partly == 1 ? [] : reading ? sold.Where(thing => thing.Shelf == "fruit").ToArray() : sold;
            object Shelf(string id, Thing[] things) => new { id, count = things.Length, products = Cards(things.Take(12)) };
            var shelves = ShelfOrder.Select(id => (id, things: ready.Where(thing => thing.Shelf == id).ToArray())).Where(entry => entry.things.Length > 0).ToArray();
            return Json(new
            {
                shop = View(branch), fetching = reading, failed = false,
                aisles = shelves.Select(entry => new { entry.id, picture = entry.things.FirstOrDefault(thing => thing.Picture)?.Id }).ToArray(),
                shelves = ready.Length == 0 ? [] : (query["liked"] == "1" ? LikedShelves(branch.Id) : []).Concat(new[] { Shelf("usual", ready.Where(thing => thing.Id is "p-milk" or "p-bread" or "p-banana").ToArray()), Shelf("offers", ready.Where(thing => thing.Was is not null).ToArray()) })
                    .Concat(shelves.Select(entry => Shelf(entry.id, entry.things))).ToArray()
            });
        }
        if (!path.StartsWith("/api/groceries/products/", StringComparison.Ordinal)) return null;
        var rest = path["/api/groceries/products/".Length..].Split('/');
        if (ThingOf(rest[0]) is not { } chosen) return Json(new { error = "This product is no longer sold at your shops." }, HttpStatusCode.NotFound);
        if (rest is [_, "nutrition"])
            return Json(chosen.Id switch
            {
                "p-milk" => new { source = "label", per = "ml", pack = 1000, values = new Dictionary<string, double?> { ["kcal"] = 57, ["fat"] = 2.8, ["saturated"] = 1.9, ["carbs"] = 4.7, ["sugar"] = 4.7, ["fibre"] = null, ["protein"] = 3.2, ["salt"] = .13 } },
                "p-banana" => new { source = "typical", per = "g", pack = (int?)null, values = new Dictionary<string, double?> { ["kcal"] = 89, ["fat"] = .3, ["carbs"] = 20.2, ["protein"] = 1.1 } },
                _ => (object)new { source = (string?)null }
            });
        if (request.Method != HttpMethod.Put)
        {
            var shops = asked.Length > 0 ? asked : [.. Shops];
            var everywhere = chosen == Serrano || Fresh(chosen) || chosen.Id.All(char.IsDigit);
            return Json(new { product = Card(chosen, query["at"] ?? "lidl-1"), per = Fresh(chosen) && chosen.Step > 0 ? "kg" : "", offers = shops.Where(shop => everywhere || PriceAt(chosen, shop) is not null).Select(shop => Row(chosen, shop)).ToArray(), liked = Liked.Contains(chosen.Id), online = chosen == Serrano ? new { chain = "Auchan", price = 1569, was = (int?)null, seen = (long?)null } : chosen.Id == "p-butter" ? new { chain = "Auchan", price = 899, was = (int?)1299, seen = (long?)1798000000 } : null });
        }
        var count = (int)body!["count"]!;
        Counts++;
        revision++;
        var row = Items.FirstOrDefault(item => !(bool)item["done"]! && Meant.TryGetValue((string)item["name"]!, out var meant) && meant.Product == chosen.Id);
        if (count == 0)
        {
            if (row is not null) Items.Remove(row);
            return Json(new { revision, item = (object?)null });
        }
        Meant[chosen.List] = (chosen.Id, count);
        if (row is null)
        {
            Items.Add(row = Item(chosen.List, "", "fixture"));
            row["aisle"] = chosen.Aisle;
            Costs[chosen.List] = new() { ["lidl"] = 0 };
        }
        row["amount"] = Amount(chosen, count);
        Costs[chosen.List] = new[] { "lidl-1", "spar-1", "penny-1" }.Where(shop => PriceAt(chosen, shop) is not null).ToDictionary(shop => shop.Split('-')[0], shop => PriceAt(chosen, shop)!.Value * count);
        return Json(new { revision, item = Marked(row) });
    }
}
