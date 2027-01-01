using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace MusicPopupHost;

// Groceries (17 Dec 2026): an in-memory family list and recipe book for tests/groceries.cjs. The state is shared by
// every page, so that test runs its browser profiles one after another and resets before each.
public static partial class GroceriesFixture
{
    static readonly object Gate = new();
    static readonly List<JsonObject> Items = [];
    static long revision;
    public static volatile bool NoLine;
    static int next;

    static readonly Dictionary<string, string> Aisles = new(StringComparer.OrdinalIgnoreCase)
    {
        ["bananas"] = "produce", ["tomatoes"] = "produce", ["onions"] = "produce", ["milk"] = "dairy", ["eggs"] = "dairy",
        ["sour cream"] = "dairy", ["bread"] = "bakery", ["chicken thighs"] = "meat", ["paprika"] = "produce", ["flour"] = "pantry", ["coffee"] = "pantry", ["potatoes"] = "produce", ["smoked sausage"] = "meat", ["beef shin"] = "meat"
    };

    static string Id() => (++next).ToString("x32");

    static JsonObject Item(string name, string amount, string by, bool done = false) => new()
    {
        ["id"] = Id(), ["name"] = name, ["amount"] = amount, ["aisle"] = Aisles.GetValueOrDefault(name, "other"), ["added_by"] = by,
        ["done"] = done, ["created"] = next, ["done_at"] = done ? next : null, ["done_by"] = done ? by : null
    };

    // "default": a short list and one recipe, no shops. "book": seven recipes with pictures, three shops and dinners. "empty": nothing.
    public static void Reset(string state)
    {
        lock (Gate)
        {
            Items.Clear(); revision = 1; next = 0;
            ResetTrips(state);
            ResetPrices();
            ResetShop(state);
            ResetRecipes(state);
            if (state == "empty") return;
            Items.AddRange([Item("Bananas", "6", "fixture"), Item("Tomatoes", "500 g", "june"), Item("Milk", "2 l", "fixture"),
                            Item("Bread", "1", "june"), Item("Eggs", "10", "fixture", done: true)]);
        }
    }

    static HttpResponseMessage Json(object value, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(JsonSerializer.Serialize(value), System.Text.Encoding.UTF8, "application/json") };

    static void Add(string name, string amount, string by)
    {
        var same = Items.FirstOrDefault(item => !(bool)item["done"]! && string.Equals((string)item["name"]!, name.Trim(), StringComparison.OrdinalIgnoreCase));
        if (same is null) Items.Add(Item(name.Trim(), amount, by));
        else same["amount"] = string.IsNullOrEmpty((string)same["amount"]!) ? amount : string.IsNullOrEmpty(amount) ? same["amount"]!.GetValue<string>()
            : int.TryParse((string)same["amount"]!, out var a) && int.TryParse(amount, out var b) ? (a + b).ToString() : $"{same["amount"]} + {amount}";
    }

    public static async Task<HttpResponseMessage> Reply(HttpRequestMessage request, CancellationToken token)
    {
        var path = request.RequestUri!.AbsolutePath;
        if (NoLine) throw new HttpRequestException("No connection in the shop.");
        if (await LiveReply(request, token) is { } live) return live;
        if (path == "/api/recipes/pictures") return Json(new { picture = new string('f', 64) }, HttpStatusCode.Created);
        if (path.StartsWith("/api/recipes/pictures/", StringComparison.Ordinal) && DishPhoto is { } dish) return new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(dish) { Headers = { ContentType = new("image/png") } } };
        var body = request.Content is null ? null : JsonNode.Parse(await request.Content.ReadAsStringAsync(token) is { Length: > 0 } text ? text : "{}") as JsonObject;
        await Task.Delay(120, token);
        if (await ReadReply(request, path, body, token) is { } read) return read;
        lock (Gate)
        {
            if (path == "/api/groceries" && request.Method == HttpMethod.Get)
            {
                var since = request.RequestUri.Query.Replace("?since=", "");
                if (long.TryParse(since, out var known) && known == revision) return Json(new { revision, changed = false });
                return Json(new { revision, changed = true, items = Items.Select(Marked).ToArray(), shoppers = Shoppers.ToArray(), asks = Asks.ToArray() });
            }
            if (path == "/api/groceries/items" && request.Method == HttpMethod.Post)
            {
                Add((string)body!["name"]!, (string?)body["amount"] ?? "", "fixture");
                revision++;
                var added = Items.First(item => string.Equals((string)item["name"]!, ((string)body["name"]!).Trim(), StringComparison.OrdinalIgnoreCase) && !(bool)item["done"]!);
                return Json(new { revision, item = added.DeepClone() }, HttpStatusCode.Created);
            }
            if (TripReply(request, path, body) is { } trip) return trip;
            if (ShopReply(request, path, body) is { } shop) return shop;
            if (PriceReply(request, path, body) is { } prices) return prices;
            if (path.StartsWith("/api/groceries/items/", StringComparison.Ordinal))
            {
                var item = Items.FirstOrDefault(entry => (string)entry["id"]! == path[21..]);
                if (item is null) return Json(new { error = "This item is no longer on the list." }, HttpStatusCode.NotFound);
                revision++;
                if (request.Method == HttpMethod.Delete) { Items.Remove(item); return Json(new { revision }); }
                foreach (var (key, value) in body!) item[key] = value?.DeepClone();
                if (body.ContainsKey("done")) (item["done_at"], item["done_by"]) = (bool)body["done"]! ? (++next, "fixture") : ((JsonNode?)null, (JsonNode?)null);
                return Json(new { revision, item = Marked(item) });
            }
            if (path == "/api/groceries/clear")
            {
                var removed = Items.RemoveAll(item => (bool)item["done"]!);
                revision++;
                return Json(new { revision, removed });
            }
            if (PlanReply(request, path, body) is { } plan) return plan;
            return RecipeReply(request, path, body) ?? Json(new { error = "Unknown path." }, HttpStatusCode.NotFound);
        }
    }
}
