using System.Net;
using System.Text.Json.Nodes;
using FamilyHub.App.Components;

namespace MusicPopupHost;

// The week of meals for tests/meal_plan.cjs (29 Dec 2026), with the answers of music_web/meal_plan_routes.py. Dishes are taken in
// a fixed order, so a test knows what comes next.
public static partial class GroceriesFixture
{
    static JsonObject planSettings = new();
    static bool planFails, planWaits;

    static JsonObject UsualSettings() => new() { ["meals"] = new JsonArray("breakfast", "lunch", "dinner"), ["people"] = 4, ["goal"] = "variety", ["again"] = true, ["leave_out"] = new JsonArray() };

    static void PlanFixture() => planSettings = UsualSettings();

    // "week": seven filled days. "empty": none. "fail" and "slow" only change the next answers; "works" ends both.
    public static void PlanState(string state)
    {
        lock (Gate)
        {
            if (state is "fail" or "slow" or "works") { (planFails, planWaits) = (state == "fail", state == "slow"); return; }
            (planFails, planWaits) = (false, false);
            planSettings = UsualSettings();
            Dinners.Clear();
            if (state == "week") FillPlan(DateOnly.FromDateTime(DateTime.Now));
        }
    }

    static string[] Fits(string meal) => meal switch
    {
        "breakfast" => ["Palacsinta"], "snack" => ["Palacsinta"], _ => ["Paprikás csirke", "Rakott krumpli", "Bolognai spagetti", "Lecsó", "Gulyásleves"]
    };

    static JsonObject Titled(string title) => Recipes.First(recipe => (string)recipe["title"]! == title);

    static bool LeftOut(JsonObject recipe) => planSettings["leave_out"]!.AsArray().Any(word => recipe["ingredients"]!.AsArray().Any(entry =>
        GroceryModels.Fold((string)entry!["name"]!).Contains((string)word! == "pork" ? "sausage" : GroceryModels.Fold((string)word!))));

    static void FillPlan(DateOnly from)
    {
        var last = from.AddDays(6).ToString("O");
        Dinners.RemoveAll(meal => (bool)meal["auto"]! && (int)meal["added"]! == 0 && string.CompareOrdinal((string)meal["day"], last) <= 0);
        for (var step = 0; step < 7; step++)
            foreach (var meal in planSettings["meals"]!.AsArray().Select(meal => (string)meal!))
            {
                var day = from.AddDays(step).ToString("O");
                if (Dinners.Any(other => (string)other["day"]! == day && (string)other["meal"]! == meal)) continue;
                var before = from.AddDays(step - 1).ToString("O");
                var again = meal == "lunch" && (bool)planSettings["again"]! ? Dinners.FirstOrDefault(other => (string)other["day"]! == before && (string)other["meal"]! == "dinner") : null;
                var fits = Fits(meal).Select(Titled).Where(recipe => !LeftOut(recipe)).ToArray();
                if (fits.Length == 0 && again is null) continue;
                Dinners.Add(Dinner(day, meal, again is null ? fits[(step + (meal == "lunch" ? 2 : 0)) % fits.Length] : Recipes.First(recipe => (string)recipe["id"]! == (string)again["recipe"]!), (int)planSettings["people"]!, true));
            }
    }

    static object PlanWeek(string from)
    {
        var meals = Dinners.Where(meal => string.CompareOrdinal((string)meal["day"], from) >= 0).OrderBy(meal => (string)meal["day"], StringComparer.Ordinal).ToArray();
        return new
        {
            from, days = 7, to_add = PlanRows(from).Count(row => !(bool)row["home"]! && (bool)row["new"]!), settings = planSettings.DeepClone(),
            meals = meals.Select(meal =>
            {
                var recipe = Recipes.First(recipe => (string)recipe["id"]! == (string)meal["recipe"]!);
                var before = DateOnly.Parse((string)meal["day"]!).AddDays(-1).ToString("O");
                var sent = meal.DeepClone();
                (sent["title"], sent["picture"], sent["kcal"]) = ((string)recipe["title"]!, (string)recipe["picture"]!, 380 + 40 * ((string)recipe["title"]!).Length % 400);
                sent["price"] = Shops.Count == 0 ? null : System.Text.Json.JsonSerializer.SerializeToNode(Portion(recipe));
                sent["cooked"] = (string)meal["meal"]! == "lunch" && Dinners.Any(other => (string)other["day"]! == before && (string)other["meal"]! == "dinner" && (string)other["recipe"]! == (string)meal["recipe"]!) ? before : null;
                return sent;
            }).ToArray()
        };
    }

    static JsonObject[] PlanRows(string from) => Dinners.Where(meal => string.CompareOrdinal((string)meal["day"], from) >= 0)
        .SelectMany(meal => Recipes.First(recipe => (string)recipe["id"]! == (string)meal["recipe"]!) is var recipe ? recipe["ingredients"]!.AsArray().Select(entry =>
            (Name: (string)entry!["name"]!, Amount: GroceryModels.ScaleAmount((string)entry["amount"]!, (double)(int)meal["portions"]! / (int)recipe["portions"]!), Day: (string)meal["day"]!, New: (int)meal["added"]! == 0)) : [])
        .GroupBy(entry => entry.Name).Select((group, index) => new JsonObject
        {
            ["id"] = index.ToString(), ["name"] = group.Key, ["amount"] = group.First().Amount, ["days"] = new JsonArray(group.Select(entry => entry.Day).Distinct().Select(day => (JsonNode)day).ToArray()),
            ["home"] = Home.Contains(GroceryModels.Fold(group.Key)), ["aisle"] = AisleOf(group.Key), ["new"] = group.Any(entry => entry.New)
        }).ToArray();

    static string AisleOf(string name) => name switch
    {
        "Potatoes" or "Onions" or "Tomatoes" or "Green peppers" => "produce", "Sour cream" or "Milk" or "Eggs" => "dairy", "Flour" or "Spaghetti" or "Paprika" => "pantry", _ => "meat"
    };

    static HttpResponseMessage? PlanReply(HttpRequestMessage request, string path, JsonObject? body)
    {
        if (!path.StartsWith("/api/plan", StringComparison.Ordinal)) return null;
        if (planWaits) Thread.Sleep(1200);
        if (planFails) return Json(new { error = "Fixture failure" }, HttpStatusCode.ServiceUnavailable);
        var query = System.Web.HttpUtility.ParseQueryString(request.RequestUri!.Query);
        var from = query["from"] ?? "";
        if (path == "/api/plan/fill")
        {
            planSettings = (JsonObject)body!["settings"]!.DeepClone();
            FillPlan(DateOnly.Parse(from)); // "passed" depends on the hour of the test, so it is left out
        }
        if (path == "/api/plan/ideas")
            return Json(new
            {
                ideas = Fits(query["meal"]!).Select(Titled).Where(recipe => (string)recipe["id"]! != query["current"] && !LeftOut(recipe))
                    .Select(recipe => new { id = (string)recipe["id"]!, title = (string)recipe["title"]!, picture = (string)recipe["picture"]!, kcal = 500, minutes = 40 }).ToArray()
            });
        if (path == "/api/plan/needs")
        {
            var rows = PlanRows(from);
            var answer = Priced(rows.Select(row => new JsonObject { ["id"] = (string)row["id"]!, ["name"] = (string)row["name"]!, ["done"] = (bool)row["home"]! }).ToArray());
            answer["needs"] = new JsonArray(rows.Select(row => (JsonNode)row.DeepClone()).ToArray());
            return Json(answer);
        }
        if (path == "/api/plan/list")
        {
            var rows = PlanRows(from).Where(row => !(bool)row["home"]! && (bool)row["new"]!).ToArray();
            foreach (var row in rows) Add((string)row["name"]!, (string)row["amount"]!, "fixture");
            foreach (var meal in Dinners) meal["added"] = meal["portions"]!.DeepClone();
            return Json(new { revision = ++revision, added = rows.Length });
        }
        if (path == "/api/plan/meals") Dinners.Add(Dinner((string)body!["day"]!, (string)body["meal"]!, Recipes.First(recipe => (string)recipe["id"]! == (string)body["recipe"]!), (int)body["portions"]!));
        else if (path.StartsWith("/api/plan/meals/", StringComparison.Ordinal))
        {
            var meal = Dinners.FirstOrDefault(entry => (string)entry["id"]! == path[16..]);
            if (meal is null) return Json(new { error = "This meal is no longer in the plan." }, HttpStatusCode.NotFound);
            if (request.Method == HttpMethod.Delete) Dinners.Remove(meal);
            else
            {
                var old = (string)meal["recipe"]!;
                if ((bool?)body!["another"] == true)
                {
                    var fits = Fits((string)meal["meal"]!).Select(Titled).Where(recipe => !LeftOut(recipe)).Select(recipe => (string)recipe["id"]!).ToList();
                    if (fits.All(id => id == old)) return Json(new { error = "There is no other dish for this meal." }, HttpStatusCode.Conflict);
                    meal["recipe"] = fits[(fits.IndexOf(old) + 1) % fits.Count];
                }
                foreach (var key in new[] { "recipe", "portions" }) if (body[key] is { } value) meal[key] = value.DeepClone();
                (meal["added"], meal["auto"]) = (0, false);
                var after = DateOnly.Parse((string)meal["day"]!).AddDays(1).ToString("O");
                foreach (var lunch in Dinners.Where(other => (string)meal["meal"]! == "dinner" && (string)other["day"]! == after && (string)other["meal"]! == "lunch" && (string)other["recipe"]! == old && (bool)other["auto"]!))
                    lunch["recipe"] = meal["recipe"]!.DeepClone();
            }
        }
        return Json(PlanWeek(from));
    }
}
