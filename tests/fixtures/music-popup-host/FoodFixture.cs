using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace MusicPopupHost;

// The food diary for tests/food.cjs (29 Dec 2026): foods, one person's days and the lookup, with the answers of music_web/food.py.
public static class FoodFixture
{
    static readonly object Gate = new();
    static readonly List<JsonObject> Foods = [];
    static readonly List<JsonObject> Diary = [];
    static readonly Dictionary<string, string[]> Usual = [];
    static readonly string[] Letters = ["", "E", "D", "C", "B", "A"];
    static int next;
    static bool fail, slow;

    static string Id() => (++next).ToString("x32");

    static JsonObject Food(string name, string hu, string place, string icon, string unit, double amount, double kcal, double protein, double carbs, double fat, string? score, string brand = "", int? cost = null, bool rough = false) => new()
    {
        ["id"] = Id(), ["name"] = name, ["hu"] = hu, ["place"] = place, ["brand"] = brand, ["icon"] = icon, ["unit"] = unit, ["amount"] = amount,
        ["values"] = new JsonObject { ["kcal"] = kcal, ["protein"] = protein, ["carbs"] = carbs, ["fat"] = fat, ["sugar"] = Math.Round(carbs / 5, 1), ["saturated"] = Math.Round(fat / 3, 1), ["fibre"] = 2, ["salt"] = .8 },
        ["grams"] = 100, ["cost"] = cost, ["plants"] = 0, ["about"] = brand.Length > 0, ["rough"] = rough, ["drink"] = place == "drinks", ["sweetened"] = false, ["score"] = score
    };

    // "day": foods, a day half eaten and a month behind it. "rich": the same with a crowded lunch. "empty": the foods alone.
    // "fail" and "slow" only change the next answers; "works" ends both.
    public static void Reset(string state)
    {
        lock (Gate)
        {
            if (state is "fail" or "slow" or "works") { (fail, slow) = (state == "fail", state == "slow"); return; }
            (fail, slow, next) = (false, false, 5000);
            Foods.Clear(); Diary.Clear(); Usual.Clear();
            Foods.AddRange([
                Food("Scrambled eggs", "Rántotta", "home", "scrambled-eggs", "portion", 1, 210, 14, 2, 16, "C", rough: true), Food("Toast with butter", "Vajas pirítós", "home", "toast", "slice", 1, 120, 3, 15, 5.5, "D"),
                Food("Chicken soup", "Húsleves", "home", "soup", "bowl", 1, 180, 15, 17, 5.5, "B", rough: true), Food("Spaghetti bolognese", "Bolognai spagetti", "home", "spaghetti", "portion", 1, 620, 32, 74, 21, "B", rough: true),
                Food("Chicken paprikash with nokedli", "Paprikás csirke nokedlivel", "home", "stew", "portion", 1, 680, 43, 58, 30, "B", rough: true),
                Food("Zinger", "Zinger", "fastfood", "burger", "piece", 1, 490, 25, 45, 23, "D", "KFC", 2390), Food("Strips", "Strips", "fastfood", "strips", "piece", 1, 95, 8, 5, 5, "D", "KFC", 590),
                Food("Small fries", "Kis sült krumpli", "fastfood", "fries", "portion", 1, 250, 3, 33, 12, "C", "KFC", 890), Food("Cheeseburger", "Sajtburger", "fastfood", "burger", "piece", 1, 300, 15, 31, 13, "D", "McDonald's", 890),
                Food("Butter popcorn", "Vajas popcorn", "cinema", "popcorn", "l", 1, 185, 2.8, 18, 11, "E", cost: 420), Food("Coffee with milk", "Tejes kávé", "drinks", "coffee", "cup", 1, 45, 2.4, 3.6, 2.4, "B"),
                Food("Sugar free lemon soda", "Cukormentes citromos üdítő", "drinks", "lemon-soda", "can", 1, 3, 0, 0, 0, "C"), Food("Banana", "Banán", "shop", "banana", "piece", 1, 107, 1.3, 24, .4, "A"),
                Food("Protein shake with milk", "Fehérjeturmix tejjel", "supplements", "shake", "glass", 1, 275, 32, 17, 9.5, "C"), Food("Creatine", "Kreatin", "supplements", "creatine", "scoop", 1, 0, 0, 0, 0, null),
                Food("Kakaós csiga", "Kakaós csiga", "bakery", "pie", "piece", 1, 340, 6, 47, 14, "E", cost: 550), Food("Chocolate cake", "Csokoládétorta", "sweets", "cake", "slice", 1, 370, 5, 50, 17, "E")]);
            if (state == "empty") return;
            var today = DateOnly.FromDateTime(DateTime.Now);
            Write(today, "breakfast", ("Scrambled eggs", 1), ("Toast with butter", 2), ("Coffee with milk", 1));
            Write(today, "lunch", ("Chicken soup", 1.5), ("Spaghetti bolognese", 1));
            Write(today, "snack", ("Protein shake with milk", 1));
            if (state == "rich") Write(today, "lunch", ("Zinger", 1), ("Strips", 3), ("Small fries", 1), ("Butter popcorn", 4.8), ("Chicken paprikash with nokedli", 2), ("Chocolate cake", 1));
            string[][] dinners = [["Chicken soup", "Banana"], ["Spaghetti bolognese"], ["Zinger", "Strips", "Small fries"], ["Chicken paprikash with nokedli", "Banana"], ["Butter popcorn", "Kakaós csiga"], ["Banana", "Banana"]];
            for (var back = 1; back < 40; back++)
            {
                if (back % 11 == 0) continue;
                Write(today.AddDays(-back), "dinner", dinners[back * 7 % 6].Select(name => (name, 1.0)).ToArray());
                Write(today.AddDays(-back), "lunch", (back % 3 == 0 ? "Chicken soup" : "Spaghetti bolognese", 1));
            }
            foreach (var (meal, names) in new[] { ("breakfast", new[] { "Coffee with milk", "Scrambled eggs", "Banana" }), ("lunch", ["Spaghetti bolognese", "Chicken soup"]), ("dinner", ["Chicken paprikash with nokedli", "Banana", "Coffee with milk", "Spaghetti bolognese"]) })
                Usual[meal] = names.Select(name => (string)Named(name)["id"]!).ToArray();
        }
    }

    static JsonObject Named(string name) => Foods.First(food => (string)food["name"]! == name);

    static void Write(DateOnly day, string meal, params (string Name, double Amount)[] foods)
    {
        foreach (var (name, amount) in foods) Diary.Add(Entry(day.ToString("O"), meal, Id(), Named(name), amount, false));
    }

    static JsonObject Entry(string day, string meal, string id, JsonObject food, double amount, bool planned) => new()
    { ["day"] = day, ["id"] = id, ["meal"] = meal, ["food"] = food.DeepClone(), ["amount"] = amount, ["planned"] = planned, ["at"] = ++next };

    // A combined food as music_web/food_sets.py makes it, or the same one with other amounts.
    static JsonObject Set(string name, IEnumerable<(JsonNode Food, double Amount)> parts, string? id = null)
    {
        var all = parts.ToArray();
        var eaten = all.Where(part => part.Amount > 0).ToArray();
        double Sum(string value) => Math.Round(eaten.Sum(part => (double)part.Food["values"]![value]! * part.Amount / (double)part.Food["amount"]!), 1);
        var set = Food(name, name, "home", (string)eaten[0].Food["icon"]!, "portion", 1, Sum("kcal"), Sum("protein"), Sum("carbs"), Sum("fat"), "C");
        set.Remove("hu");
        if (id is not null) set["id"] = id;
        set["parts"] = new JsonArray([.. all.Select(part => new JsonObject { ["food"] = part.Food.DeepClone(), ["amount"] = part.Amount })]);
        return set;
    }

    static JsonObject With(JsonNode set, JsonNode amounts, string? name = null) =>
        Set(name ?? (string)set["name"]!, set["parts"]!.AsArray().Zip(amounts.AsArray(), (part, amount) => (part!["food"]!, (double)amount!)), (string)set["id"]!);

    static JsonNode[] Of(string day) => Diary.Where(entry => (string)entry["day"]! == day).Select(entry => entry.DeepClone()).ToArray();

    public static object Written() { lock (Gate) return Diary.Skip(0).Select(entry => new { day = (string)entry["day"]!, meal = (string)entry["meal"]!, name = (string)entry["food"]!["name"]!, amount = (double)entry["amount"]!, planned = (bool)entry["planned"]! }).ToArray(); }

    static HttpResponseMessage Json(object value, HttpStatusCode status = HttpStatusCode.OK) => new(status) { Content = new StringContent(JsonSerializer.Serialize(value), System.Text.Encoding.UTF8, "application/json") };

    static JsonObject Saved(JsonObject sent, string? id = null)
    {
        var food = (JsonObject)sent.DeepClone();
        food["id"] = id ?? Id();
        food["score"] ??= "C";
        Foods.RemoveAll(other => (string)other["id"]! == (string)food["id"]!);
        Foods.Add(food);
        return food;
    }

    public static async Task<HttpResponseMessage> Reply(HttpRequestMessage request, CancellationToken token)
    {
        var path = request.RequestUri!.AbsolutePath["/api/food".Length..];
        var query = System.Web.HttpUtility.ParseQueryString(request.RequestUri.Query);
        var body = request.Content is null ? null : JsonNode.Parse(await request.Content.ReadAsStringAsync(token)) as JsonObject;
        if (slow) await Task.Delay(1500, token);
        if (fail) return Json(new { error = "Fixture failure" }, HttpStatusCode.ServiceUnavailable);
        if (path == "/find") await Task.Delay(500, token);
        lock (Gate)
        {
            var id = path.Split('/').Last();
            JsonObject? entry = Diary.FirstOrDefault(entry => (string)entry["id"]! == id), food = Foods.FirstOrDefault(food => (string)food["id"]! == id);
            switch (path.Split('/')[1])
            {
                case "day": return Json(new { day = query["day"], entries = Of(query["day"]!) });
                case "month":
                    return Json(new
                    {
                        days = Diary.Where(entry => ((string)entry["day"]!).StartsWith(query["month"]!) && !(bool)entry["planned"]!).GroupBy(entry => (string)entry["day"]!).ToDictionary(group => group.Key, group =>
                        {
                            double Sum(string value) => group.Sum(entry => (double)entry["food"]!["values"]![value]! * (double)entry["amount"]! / (double)entry["food"]!["amount"]!);
                            var graded = group.Where(entry => entry["food"]!["score"] is not null).ToArray();
                            double Weight(JsonObject entry) => (double)entry["food"]!["values"]!["kcal"]! * (double)entry["amount"]!;
                            return new { kcal = Sum("kcal"), protein = Sum("protein"), carbs = Sum("carbs"), fat = Sum("fat"), quality = graded.Sum(entry => Weight(entry) * Array.IndexOf(Letters, (string)entry["food"]!["score"]!)) / graded.Sum(Weight) };
                        })
                    });
                case "find":
                    var text = (string)body!["text"]!;
                    if (text.Contains("offline")) return Json(new { error = "no" }, HttpStatusCode.ServiceUnavailable);
                    if (!text.Contains("popcorn") && !text.Contains("KFC")) return Json(new { foods = Array.Empty<object>(), unread = 0 });
                    JsonObject New(string name, string place, string icon, string unit, double amount, double kcal, double protein, double carbs, double fat, string score, string brand, int? cost, bool rough = false)
                    {
                        var made = Food(name, "", place, icon, unit, amount, kcal, protein, carbs, fat, score, brand, cost, rough);
                        made.Remove("id"); made.Remove("hu");
                        return made;
                    }
                    return Json(new
                    {
                        unread = text.Contains("odd") ? 1 : 0,
                        foods = text.Contains("KFC") ? new[] { New("Zinger", "fastfood", "burger", "piece", 1, 999, 1, 1, 1, "D", "KFC", 1), New("Strips", "fastfood", "strips", "piece", 3, 999, 1, 1, 1, "D", "KFC", 1), New("Garlic sauce", "fastfood", "sauce", "piece", 1, 110, .5, 3, 11, "D", "KFC", 290) }
                            : new[] { New("Butter popcorn, large", "cinema", "popcorn", "l", 4.8, 850, 15, 85, 50, "D", "Cinema City", 3290), New("Sprite Zero", "drinks", "lemon-soda", "l", 1, 10, 0, 0, 0, "B", "Sprite", 650), New("Grandma's soup", "home", "soup", "bowl", 1, 220, 6, 28, 8, "A", "", null, true) }
                    });
                case "combine":
                    var wanted = body!["entries"]!.AsArray().Select(one => (string)one!).ToArray();
                    var chosen = Diary.Where(one => wanted.Contains((string)one["id"]!)).ToArray();
                    if (Foods.Any(one => (string)one["name"]! == (string)body["name"]!)) return Json(new { error = "name" }, HttpStatusCode.Conflict);
                    var set = Set((string)body["name"]!, chosen.Select(one => (one["food"]!, (double)one["amount"]!)));
                    Foods.Add(set);
                    var first = Diary.IndexOf(chosen[0]);
                    var whole = Entry((string)chosen[0]["day"]!, (string)chosen[0]["meal"]!, (string)body["id"]!, set, 1, (bool)chosen[0]["planned"]!);
                    Diary.Insert(first, whole);
                    Diary.RemoveAll(one => chosen.Contains(one));
                    return Json(new { food = set, entries = Of((string)whole["day"]!) }, HttpStatusCode.Created);
                case "entries" when id == "split":
                    var joined = Diary.First(one => (string)one["id"]! == path.Split('/')[2]);
                    var at = Diary.IndexOf(joined);
                    Diary.InsertRange(at, joined["food"]!["parts"]!.AsArray().Where(part => (double)part!["amount"]! > 0).Select(part => Entry((string)joined["day"]!, (string)joined["meal"]!, Id(), part!["food"]!.AsObject(), (double)part["amount"]!, (bool)joined["planned"]!)));
                    Diary.Remove(joined);
                    return Json(new { entries = Of((string)joined["day"]!) });
                case "recipes":
                    return Json(new { food = Saved(new JsonObject { ["name"] = "Lecsó", ["place"] = "home", ["brand"] = "", ["icon"] = "plate", ["unit"] = "portion", ["amount"] = 1, ["values"] = new JsonObject { ["kcal"] = 260, ["protein"] = 6, ["carbs"] = 20, ["fat"] = 16 },
                        ["grams"] = 400, ["cost"] = null, ["plants"] = 90, ["about"] = true, ["rough"] = true, ["drink"] = false, ["sweetened"] = false, ["score"] = "A", ["recipe"] = id, ["picture"] = "" }) });
                case "foods" when request.Method == HttpMethod.Get: return Json(new { foods = Foods, usual = Usual });
                case "foods" when request.Method == HttpMethod.Post: return Json(new { foods = body!["foods"]!.AsArray().Select(sent => Saved(sent!.AsObject())).ToArray() }, HttpStatusCode.Created);
                case "foods" when food is null: return Json(new { error = "gone" }, HttpStatusCode.NotFound);
                case "foods" when request.Method == HttpMethod.Put && food["parts"] is not null:
                    Foods[Foods.IndexOf(food)] = With(food, body!["parts"]!, (string)body["name"]!);
                    return Json(new { food = Foods.First(one => (string)one["id"]! == id) });
                case "foods" when request.Method == HttpMethod.Put: return Json(new { food = Saved(body!, id) });
                case "foods": Foods.Remove(food); return Json(new { ok = true });
                case "entries" when request.Method == HttpMethod.Post:
                    foreach (var item in body!["items"]!.AsArray().Where(item => Diary.All(entry => (string)entry["id"]! != (string)item!["id"]!)))
                    {
                        var added = Foods.First(food => (string)food["id"]! == (string)item!["food"]!);
                        Diary.Add(Entry((string)body["day"]!, (string)body["meal"]!, (string)item!["id"]!, item["parts"] is { } amounts ? With(added, amounts) : added, (double)item["amount"]!, (bool)body["planned"]!));
                    }
                    return Json(new { entries = Of((string)body["day"]!) }, HttpStatusCode.Created);
                case "entries" when entry is null: return Json(new { error = "gone" }, HttpStatusCode.NotFound);
                case "entries" when request.Method == HttpMethod.Delete: Diary.Remove(entry); return Json(new { ok = true });
                case "entries":
                    foreach (var key in new[] { "amount", "meal", "planned" }) entry[key] = body![key]!.DeepClone();
                    if (body!["parts"] is { } changed) entry["food"] = With(entry["food"]!, changed);
                    if ((bool?)body!["fresh"] == true) entry["food"] = Foods.First(food => (string)food["id"]! == (string)entry["food"]!["id"]!).DeepClone();
                    return Json(new { ok = true });
            }
        }
        return Json(new { error = "Unknown" }, HttpStatusCode.NotFound);
    }
}
