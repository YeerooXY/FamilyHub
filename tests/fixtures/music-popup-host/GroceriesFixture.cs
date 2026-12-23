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
    static readonly List<JsonObject> Recipes = [];
    static long revision;
    static int next;

    static readonly Dictionary<string, string> Aisles = new(StringComparer.OrdinalIgnoreCase)
    {
        ["bananas"] = "produce", ["tomatoes"] = "produce", ["onions"] = "produce", ["milk"] = "dairy", ["eggs"] = "dairy",
        ["sour cream"] = "dairy", ["bread"] = "bakery", ["chicken thighs"] = "meat", ["paprika"] = "produce", ["flour"] = "pantry", ["coffee"] = "pantry"
    };

    static string Id() => (++next).ToString("x32");

    static JsonObject Item(string name, string amount, string by, bool done = false) => new()
    {
        ["id"] = Id(), ["name"] = name, ["amount"] = amount, ["aisle"] = Aisles.GetValueOrDefault(name, "other"), ["added_by"] = by,
        ["done"] = done, ["created"] = next, ["done_at"] = done ? next : null
    };

    public static void Reset(bool empty)
    {
        lock (Gate)
        {
            Items.Clear(); Recipes.Clear(); revision = 1; next = 0;
            ResetPrices();
            if (empty) return;
            Items.AddRange([Item("Bananas", "6", "fixture"), Item("Tomatoes", "500 g", "june"), Item("Milk", "2 l", "fixture"),
                            Item("Bread", "1", "june"), Item("Eggs", "10", "fixture", done: true)]);
            Recipes.Add(new JsonObject
            {
                ["id"] = Id(), ["title"] = "Paprikás csirke", ["portions"] = 4, ["notes"] = "Brown the onions, add paprika and chicken.\nStir in the sour cream at the end.",
                ["created_by"] = "fixture", ["updated"] = 1,
                ["ingredients"] = new JsonArray(
                    new JsonObject { ["name"] = "Chicken thighs", ["amount"] = "1 kg" }, new JsonObject { ["name"] = "Onions", ["amount"] = "2" },
                    new JsonObject { ["name"] = "Sour cream", ["amount"] = "200 g" }, new JsonObject { ["name"] = "Paprika", ["amount"] = "2 tbsp" },
                    new JsonObject { ["name"] = "Flour", ["amount"] = "1 tbsp" })
            });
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
        var body = request.Content is null ? null : JsonNode.Parse(await request.Content.ReadAsStringAsync(token) is { Length: > 0 } text ? text : "{}") as JsonObject;
        await Task.Delay(120, token);
        lock (Gate)
        {
            if (path == "/api/groceries" && request.Method == HttpMethod.Get)
            {
                var since = request.RequestUri.Query.Replace("?since=", "");
                if (long.TryParse(since, out var known) && known == revision) return Json(new { revision, changed = false });
                return Json(new { revision, changed = true, items = Items.Select(item => item.DeepClone()).ToArray() });
            }
            if (path == "/api/groceries/items" && request.Method == HttpMethod.Post)
            {
                Add((string)body!["name"]!, (string?)body["amount"] ?? "", "fixture");
                revision++;
                var added = Items.First(item => string.Equals((string)item["name"]!, ((string)body["name"]!).Trim(), StringComparison.OrdinalIgnoreCase) && !(bool)item["done"]!);
                return Json(new { revision, item = added.DeepClone() }, HttpStatusCode.Created);
            }
            if (PriceReply(request, path, body) is { } prices) return prices;
            if (path.StartsWith("/api/groceries/items/", StringComparison.Ordinal))
            {
                var item = Items.FirstOrDefault(entry => (string)entry["id"]! == path[21..]);
                if (item is null) return Json(new { error = "This item is no longer on the list." }, HttpStatusCode.NotFound);
                revision++;
                if (request.Method == HttpMethod.Delete) { Items.Remove(item); return Json(new { revision }); }
                foreach (var (key, value) in body!) item[key] = value?.DeepClone();
                if (body.ContainsKey("done")) item["done_at"] = (bool)body["done"]! ? ++next : null;
                return Json(new { revision, item = item.DeepClone() });
            }
            if (path == "/api/groceries/clear")
            {
                var removed = Items.RemoveAll(item => (bool)item["done"]!);
                revision++;
                return Json(new { revision, removed });
            }
            if (path == "/api/recipes" && request.Method == HttpMethod.Get)
                return Json(new { recipes = Recipes.OrderBy(recipe => (string)recipe["title"]!).Select(recipe => recipe.DeepClone()).ToArray() });
            if (path == "/api/recipes" && request.Method == HttpMethod.Post)
            {
                var recipe = (JsonObject)body!.DeepClone();
                recipe["id"] = Id(); recipe["created_by"] = "fixture"; recipe["updated"] = next;
                Recipes.Add(recipe);
                return Json(new { id = (string)recipe["id"]! }, HttpStatusCode.Created);
            }
            var id = path.Split('/')[3];
            var found = Recipes.FirstOrDefault(recipe => (string)recipe["id"]! == id);
            if (found is null) return Json(new { error = "This recipe was deleted." }, HttpStatusCode.NotFound);
            if (path.EndsWith("/add", StringComparison.Ordinal))
            {
                var skip = body!["skip"]!.AsArray().Select(index => (int)index!).ToHashSet();
                var factor = (double)(int)body["portions"]! / (int)found["portions"]!;
                var ingredients = found["ingredients"]!.AsArray();
                var count = 0;
                for (var i = 0; i < ingredients.Count; i++)
                {
                    if (skip.Contains(i)) continue;
                    Add((string)ingredients[i]!["name"]!, FamilyHub.App.Components.GroceryModels.ScaleAmount((string)ingredients[i]!["amount"]!, factor), "fixture");
                    count++;
                }
                revision++;
                return Json(new { revision, added = count });
            }
            if (request.Method == HttpMethod.Delete) { Recipes.Remove(found); return Json(new { ok = true }); }
            foreach (var (key, value) in body!) found[key] = value?.DeepClone();
            return Json(new { id });
        }
    }
}
