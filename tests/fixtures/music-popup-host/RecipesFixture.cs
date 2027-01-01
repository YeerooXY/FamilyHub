using System.Net;
using System.Text.Json.Nodes;
using FamilyHub.App.Components;

namespace MusicPopupHost;

// The recipe book for tests/groceries.cjs and tests/recipes.cjs (24 Dec 2026): recipes, reading one from a link, pictures,
// what a portion costs and what is at home, with the same answers as music_web/recipe_routes.py.
public static partial class GroceriesFixture
{
    static readonly List<JsonObject> Recipes = [];
    static readonly List<JsonObject> Dinners = [];
    static readonly HashSet<string> Home = [];

    static JsonArray Ingredients(params (string Name, string Amount, string Note)[] entries) =>
        new(entries.Select(entry => (JsonNode)new JsonObject { ["name"] = entry.Name, ["amount"] = entry.Amount, ["note"] = entry.Note }).ToArray());

    static JsonObject Recipe(string title, int portions, string notes, char picture, string source, params (string, string, string)[] entries) => new()
    {
        ["id"] = Id(), ["title"] = title, ["portions"] = portions, ["notes"] = notes, ["created_by"] = "fixture", ["updated"] = ++next,
        ["source"] = source, ["picture"] = picture == ' ' ? "" : new string(picture, 64), ["ingredients"] = Ingredients(entries)
    };

    static void ResetRecipes(string state)
    {
        Recipes.Clear(); Dinners.Clear(); Home.Clear(); Timed.Clear();
        ShareFails = false;
        if (state == "empty") return;
        Recipes.Add(Recipe("Paprikás csirke", 4, "Brown the onions, add paprika and chicken.\nCook it slowly for 50 minutes.\nStir in the sour cream at the end.", state == "book" ? 'a' : ' ', state == "book" ? "https://www.mindmegette.hu/paprikas-csirke" : "",
            ("Chicken thighs", "1 kg", ""), ("Onions", "2", "finely chopped"), ("Sour cream", "200 g", ""), ("Paprika", "2 tbsp", ""), ("Flour", "1 tbsp", "")));
        if (state != "book") return;
        Shops.AddRange(["lidl-1", "penny-1", "spar-2"]);
        Recipes.AddRange([
            Recipe("Bolognai spagetti", 4, "Cook the pasta.", 'b', "", ("Minced beef", "500 g", ""), ("Spaghetti", "500 g", ""), ("Tomatoes", "400 g", "peeled"), ("Onions", "1", "")),
            Recipe("Gulyásleves", 6, "", 'c', "", ("Beef shin", "800 g", ""), ("Potatoes", "1 kg", ""), ("Onions", "3", ""), ("Paprika", "2 tbsp", "")),
            Recipe("Lecsó", 4, "", 'd', "", ("Green peppers", "1 kg", ""), ("Tomatoes", "500 g", ""), ("Onions", "2", "")),
            Recipe("Palacsinta", 4, "", 'e', "", ("Flour", "200 g", ""), ("Eggs", "2", ""), ("Milk", "3 dl", "")),
            Recipe("Rakott krumpli", 5, "", '9', "", ("Potatoes", "1.5 kg", ""), ("Eggs", "6", ""), ("Sour cream", "400 g", ""), ("Smoked sausage", "300 g", "")),
            Recipe("Nagymama vasárnapi töltött káposztája füstölt tarjával és házi kenyérrel", 1, "", ' ', "", ("Sauerkraut", "1 kg", ""))]);
        Home.Add("flour");
        PlanFixture();
    }

    static JsonObject Dinner(string day, string meal, JsonObject recipe, int? portions, bool auto = false) => new()
    {
        ["id"] = Id(), ["day"] = day, ["meal"] = meal, ["recipe"] = (string)recipe["id"]!, ["portions"] = portions ?? (int)recipe["portions"]!, ["added"] = 0, ["auto"] = auto
    };

    static JsonObject Sent(JsonObject recipe)
    {
        var copy = (JsonObject)recipe.DeepClone();
        var home = copy["ingredients"]!.AsArray().Select((entry, index) => (entry, index)).Where(pair => Home.Contains(GroceryModels.Fold((string)pair.entry!["name"]!))).Select(pair => (JsonNode)pair.index).ToArray();
        copy.Remove("guide");
        copy["home"] = new JsonArray(home);
        return copy;
    }

    // Typed lines come as text: "2 onions, finely chopped".
    static JsonArray Typed(JsonArray sent) => new(sent.Where(entry => entry is JsonObject || !((string)entry!).EndsWith(':')).Select(entry =>
    {
        if (entry is JsonObject) return entry.DeepClone();
        var (text, note) = ((string)entry!).Split(", ", 2) is [var first, var second] ? (first, second) : ((string)entry!, "");
        var (name, amount) = GroceryModels.SplitEntry(text);
        return (JsonNode)new JsonObject { ["name"] = name, ["amount"] = amount, ["note"] = note };
    }).ToArray());

    static JsonObject[] Rows(JsonObject recipe) => recipe["ingredients"]!.AsArray().Select((entry, index) => new JsonObject { ["id"] = index.ToString(), ["name"] = (string)entry!["name"]!, ["done"] = false }).ToArray();

    static object Portion(JsonObject recipe)
    {
        var costs = Rows(recipe).Select(CostsOf).ToArray();
        return new { cost = costs.Where(cost => cost.Count > 0).Sum(cost => cost.Values.Min()) / (int)recipe["portions"]!, whole = costs.All(cost => cost.Count > 0) };
    }

    static async Task<HttpResponseMessage?> ReadReply(HttpRequestMessage request, string path, JsonObject? body, CancellationToken token)
    {
        if (path != "/api/recipes/read") return null;
        if ((string?)body!["text"] is { } text)
        {
            await Task.Delay(700, token);
            var found = text.Contains("tejszín");
            return Json(new
            {
                reason = found ? null : text.Contains("Boldog") ? "none" : "unread", recipe = new
                {
                    title = found ? "Tejszínes penne" : "", portions = found ? 3 : 4, source = "", picture = "",
                    ingredients = found ? Ingredients(("csirkemell", "500 g", "csíkokra vágva"), ("tejszín", "2 dl", ""), ("penne", "250 g", "")) : [],
                    notes = found ? "Kisütjük a húst.\nÖsszeforgatjuk a tésztával." : text
                }
            });
        }
        var link = (string)body["link"]!;
        await Task.Delay(link.Contains("slow") ? 3000 : 700, token);
        lock (Gate)
        {
            if (Recipes.FirstOrDefault(recipe => (string?)recipe["source"] == link) is { } saved) return Json(new { saved = (string)saved["id"]! });
        }
        var reason = link.Contains("refused") ? "refused" : link.Contains("empty") ? "empty" : link.Contains("gone") ? "missing" : null;
        var whole = reason is null;
        return Json(new
        {
            reason, recipe = new
            {
                title = whole || reason == "empty" ? "Palacsinta alaprecept" : "", portions = 4, source = link, picture = whole ? new string('e', 64) : "",
                ingredients = whole ? Ingredients(("liszt", "20 dkg", ""), ("tojás", "2", ""), ("tej", "3 dl", ""), ("szénsavas ásványvíz", "2 dl", ""), ("só", "1 csipet", ""), ("olaj", "0,75 dl", "a sütéshez")) : [],
                notes = whole ? "Keverőtálba töltjük a tejet, hozzáadjuk a tojást, az olajat és a sót.\nFokozatosan hozzáadjuk a lisztet.\nForró serpenyőben kisütjük." : ""
            }
        });
    }

    // ---- sharing: what would go to Downloads and the clipboard (1 Jan 2027) ----

    public static byte[] SharedFile { get; private set; } = [];
    public static string SharedName { get; private set; } = "";
    public static string SharedText { get; private set; } = "";
    public static bool ShareFails { get; set; }
    public static byte[]? DishPhoto { get; set; }

    public static bool KeepFile(string title, string kind, byte[] data, ref Task<string?> __result)
    {
        (SharedFile, SharedName) = (data, $"{title}.{kind}");
        __result = ShareFails ? Task.FromException<string?>(new IOException("No room.")) : Task.FromResult<string?>(SharedName);
        return false;
    }

    public static bool KeepText(string title, string text, ref Task<bool> __result)
    {
        SharedText = text;
        __result = Task.FromResult(true);
        return false;
    }

    // ---- how a recipe is cooked, as music_web/recipe_steps.py answers ----

    static readonly HashSet<string> Timed = [];

    static object Step(int? at, string place, string text, string shapes, params int[] uses) => new { at, place, text, shapes = shapes.Split(' ', StringSplitOptions.RemoveEmptyEntries), raw = Array.Empty<string>(), uses };

    // A recipe with the guide that the real server gives for it.
    public static void AddRecipe(string json)
    {
        var recipe = (JsonObject)JsonNode.Parse(json)!;
        recipe["id"] = Id(); recipe["created_by"] = "fixture"; recipe["updated"] = ++next;
        Recipes.Add(recipe);
    }

    static object Guide(JsonObject recipe)
    {
        if (recipe["guide"] is { } own) return own.DeepClone();
        var id = (string)recipe["id"]!;
        var values = new { kcal = 612.4, protein = 51.2, carbs = 12.6, fat = 38.9 };
        if ((string)recipe["title"]! == "Paprikás csirke" && (string?)recipe["picture"] != "")
            return Timed.Contains(id)
                ? new { minutes = 60, open = false, values, rating = 5.2, steps = new[] { Step(0, "pan", "Brown the onions, add paprika and chicken.", "onion paprika leg", 1, 3, 0), Step(0, "pot", "Put the noodles on to boil.", ""),
                    Step(10, "pan", "Cook it slowly for 50 minutes.", "onion paprika leg"), Step(60, "plate", "Stir in the sour cream at the end.", "leg cream", 2) } }
                : new { minutes = (int?)null, open = true, values, rating = 5.2, steps = new[] { Step(null, "pan", "Brown the onions, add paprika and chicken.", "onion paprika leg", 1, 3, 0),
                    Step(null, "pot", "Cook it slowly for 50 minutes.", "onion paprika leg"), Step(null, "bowl", "Stir in the sour cream at the end.", "cream", 2) } };
        var steps = GroceryModels.Steps((string)recipe["notes"]!).Select(line => Step(null, "pot", line, "")).ToArray();
        return new { minutes = (int?)null, open = false, values = (object?)null, rating = (double?)null, steps };
    }

    static HttpResponseMessage? RecipeReply(HttpRequestMessage request, string path, JsonObject? body)
    {
        if (!path.StartsWith("/api/recipes", StringComparison.Ordinal)) return null;
        var query = System.Web.HttpUtility.ParseQueryString(request.RequestUri!.Query);
        var method = request.Method;
        if (path == "/api/recipes")
        {
            if (method == HttpMethod.Get) return Json(new { recipes = Recipes.OrderBy(recipe => GroceryModels.Fold((string)recipe["title"]!), StringComparer.Ordinal).Select(Sent).ToArray() });
            var created = new JsonObject { ["id"] = Id(), ["created_by"] = "fixture", ["updated"] = next };
            Fill(created, body!);
            Recipes.Add(created);
            return Json(new { id = (string)created["id"]!, recipe = Sent(created) }, HttpStatusCode.Created);
        }
        if (path == "/api/recipes/prices") return Json(new { prices = Shops.Count == 0 ? [] : Recipes.Where(recipe => Rows(recipe).Any(row => CostsOf(row).Count > 0)).ToDictionary(recipe => (string)recipe["id"]!, Portion) });
        if (path == "/api/recipes/home")
        {
            var name = GroceryModels.Fold((string)body!["name"]!);
            if ((bool)body["home"]!) Home.Add(name); else Home.Remove(name);
            return Json(new { ok = true });
        }
        var recipe = Recipes.FirstOrDefault(entry => (string)entry["id"]! == path.Split('/')[3]);
        if (recipe is null) return Json(new { error = "This recipe was deleted." }, HttpStatusCode.NotFound);
        if (path.EndsWith("/guide", StringComparison.Ordinal))
        {
            if (method == HttpMethod.Post) Timed.Add((string)recipe["id"]!);
            return Json(Guide(recipe));
        }
        if (path.EndsWith("/prices", StringComparison.Ordinal))
        {
            var rows = Rows(recipe);
            foreach (var place in (query["skip"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries)) rows[int.Parse(place)]["done"] = true;
            return Json(Priced(rows));
        }
        if (path.EndsWith("/add", StringComparison.Ordinal))
        {
            var skip = body!["skip"]!.AsArray().Select(index => (int)index!).ToHashSet();
            var factor = (double)(int)body["portions"]! / (int)recipe["portions"]!;
            var needed = recipe["ingredients"]!.AsArray().Where((_, index) => !skip.Contains(index)).ToArray();
            foreach (var entry in needed) Add((string)entry!["name"]!, GroceryModels.ScaleAmount((string)entry["amount"]!, factor), "fixture");
            return Json(new { revision = ++revision, added = needed.Length });
        }
        if (method == HttpMethod.Delete)
        {
            Recipes.Remove(recipe);
            Dinners.RemoveAll(dinner => (string)dinner["recipe"]! == (string)recipe["id"]!);
            return Json(new { ok = true });
        }
        Fill(recipe, body!);
        return Json(new { id = (string)recipe["id"]!, recipe = Sent(recipe) });
    }

    static void Fill(JsonObject recipe, JsonObject sent)
    {
        foreach (var (key, value) in sent) recipe[key] = key == "ingredients" ? Typed(value!.AsArray()) : value?.DeepClone();
    }
}
