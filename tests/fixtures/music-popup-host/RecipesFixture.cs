using System.Net;
using System.Text.Json.Nodes;
using FamilyHub.App.Components;

namespace MusicPopupHost;

// The recipe book for tests/groceries.cjs and tests/recipes.cjs (24 Dec 2026): recipes, reading one from a link, pictures,
// what a portion costs, what is at home and the week, with the same answers as music_web/recipe_routes.py.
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
        Recipes.Clear(); Dinners.Clear(); Home.Clear();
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
        foreach (var (day, title) in new[] { (0, "Paprikás csirke"), (1, "Rakott krumpli"), (3, "Gulyásleves"), (3, "Palacsinta") })
            Dinners.Add(Dinner(DateOnly.FromDateTime(DateTime.Now).AddDays(day).ToString("O"), Recipes.First(recipe => (string)recipe["title"]! == title), null));
    }

    static JsonObject Dinner(string day, JsonObject recipe, int? portions) => new()
    {
        ["id"] = Id(), ["day"] = day, ["recipe"] = (string)recipe["id"]!, ["portions"] = portions ?? (int)recipe["portions"]!, ["added"] = 0, ["planned_by"] = "fixture"
    };

    static JsonObject Sent(JsonObject recipe)
    {
        var copy = (JsonObject)recipe.DeepClone();
        var home = copy["ingredients"]!.AsArray().Select((entry, index) => (entry, index)).Where(pair => Home.Contains(GroceryModels.Fold((string)pair.entry!["name"]!))).Select(pair => (JsonNode)pair.index).ToArray();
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

    static (JsonObject[] Rows, int ToAdd) Week(string from)
    {
        var until = DateOnly.Parse(from).AddDays(7).ToString("O");
        var names = Dinners.Where(dinner => string.CompareOrdinal((string)dinner["day"], from) >= 0 && string.CompareOrdinal((string)dinner["day"], until) < 0)
            .SelectMany(dinner => Recipes.First(recipe => (string)recipe["id"]! == (string)dinner["recipe"]!)["ingredients"]!.AsArray().Select(entry => (Name: (string)entry!["name"]!, Amount: (string)entry["amount"]!, New: (int)dinner["added"]! == 0)))
            .Where(entry => !Home.Contains(GroceryModels.Fold(entry.Name))).GroupBy(entry => entry.Name).ToArray();
        return (names.Select((group, index) => new JsonObject { ["id"] = index.ToString(), ["name"] = group.Key, ["amount"] = group.First().Amount, ["done"] = false }).ToArray(), names.Count(group => group.Any(entry => entry.New)));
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
        if (path == "/api/recipes/week" && method == HttpMethod.Get)
        {
            var from = query["from"]!;
            return Json(new { from, days = 7, dinners = Dinners.Where(dinner => string.CompareOrdinal((string)dinner["day"], from) >= 0).Select(dinner => dinner.DeepClone()).ToArray(), to_add = Week(from).ToAdd });
        }
        if (path == "/api/recipes/week")
        {
            var planned = Dinner((string)body!["day"]!, Recipes.First(recipe => (string)recipe["id"]! == (string)body["recipe"]!), (int)body["portions"]!);
            Dinners.Add(planned);
            return Json(new { id = (string)planned["id"]! }, HttpStatusCode.Created);
        }
        if (path == "/api/recipes/week/prices")
        {
            var rows = Week(query["from"]!).Rows;
            var answer = Priced(rows);
            answer["rows"] = new JsonArray(rows.Select(row => (JsonNode)new JsonObject { ["id"] = (string)row["id"]!, ["name"] = (string)row["name"]!, ["amount"] = (string)row["amount"]! }).ToArray());
            return Json(answer);
        }
        if (path == "/api/recipes/week/add")
        {
            var (rows, added) = Week(query["from"]!);
            foreach (var row in rows) Add((string)row["name"]!, (string)row["amount"]!, "fixture");
            foreach (var dinner in Dinners) dinner["added"] = dinner["portions"]!.DeepClone();
            return Json(new { revision = ++revision, added });
        }
        if (path.StartsWith("/api/recipes/week/", StringComparison.Ordinal))
        {
            var dinner = Dinners.FirstOrDefault(entry => (string)entry["id"]! == path[18..]);
            if (dinner is null) return Json(new { error = "This dinner is no longer in the plan." }, HttpStatusCode.NotFound);
            if (method == HttpMethod.Delete) Dinners.Remove(dinner);
            else foreach (var (key, value) in body!) dinner[key] = value?.DeepClone();
            dinner["added"] = 0;
            return Json(new { ok = true });
        }
        var recipe = Recipes.FirstOrDefault(entry => (string)entry["id"]! == path.Split('/')[3]);
        if (recipe is null) return Json(new { error = "This recipe was deleted." }, HttpStatusCode.NotFound);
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
