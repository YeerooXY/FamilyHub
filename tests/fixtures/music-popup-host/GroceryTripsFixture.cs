using System.Net;
using System.Text.Json.Nodes;

namespace MusicPopupHost;

// Shopping together and the bills for tests/grocery_shopping.cjs (27 Dec 2026), with the answers of music_web/grocery_trips.py
// and grocery_bills.py. June acts through /fixture/groceries/june/{what}. "asked": June asked this profile to shop.
public static partial class GroceriesFixture
{
    public sealed record FixtureShopper(string user, long started);
    public sealed record FixtureAsk(string user, string by, long at);
    public sealed record FixtureBill(string id, string day, int total, string shop, string user);

    static readonly List<FixtureShopper> Shoppers = [];
    static readonly List<FixtureAsk> Asks = [];
    static readonly List<FixtureBill> Bills = [];

    static void ResetTrips(string state)
    {
        Shoppers.Clear(); Asks.Clear(); Bills.Clear();
        if (state == "asked") Asks.Add(new("fixture", "june", 1));
        if (state != "empty") Bills.Add(new(Id(), DateTime.Today.AddMonths(-1).ToString("yyyy-MM-dd"), 24310, "Lidl", "june"));
    }

    public static void June(string what)
    {
        lock (Gate)
        {
            revision++;
            if (what == "shops") { Shoppers.Add(new("june", 1)); Asks.RemoveAll(ask => ask.user == "june"); }
            if (what == "takes-milk") { var milk = Items.First(item => (string)item["name"]! == "Milk"); (milk["done"], milk["done_at"], milk["done_by"]) = (true, ++next, "june"); }
            if (what == "adds-paprika") Items.Add(Item("Paprika", "2", "june"));
        }
    }

    static HttpResponseMessage? TripReply(HttpRequestMessage request, string path, JsonObject? body)
    {
        HttpResponseMessage State() => Json(new { revision = ++revision, shoppers = Shoppers.ToArray(), asks = Asks.ToArray() });
        if (path == "/api/groceries/trip")
        {
            Shoppers.RemoveAll(entry => entry.user == "fixture");
            Shoppers.Add(new("fixture", 2));
            Asks.RemoveAll(ask => ask.user == "fixture");
            return State();
        }
        if (path == "/api/groceries/trip/finish")
        {
            Shoppers.RemoveAll(entry => entry.user == "fixture");
            Items.RemoveAll(item => (bool)item["done"]! && (Shoppers.Count == 0 || (string?)item["done_by"] == "fixture"));
            return State();
        }
        if (path == "/api/groceries/asks") return Json(new { asks = Asks.Where(ask => ask.user == "fixture").ToArray() });
        if (path.StartsWith("/api/groceries/asks/", StringComparison.Ordinal))
        {
            var user = path[20..];
            Asks.RemoveAll(ask => ask.user == user);
            if (request.Method == HttpMethod.Put) Asks.Add(new(user, "fixture", ++next));
            return State();
        }
        if (!path.StartsWith("/api/groceries/bills", StringComparison.Ordinal)) return null;
        var id = path.Length > 21 ? path[21..] : null;
        if (id is not null && Bills.RemoveAll(bill => bill.id == id) == 0) return Json(new { error = "This bill was already deleted." }, HttpStatusCode.NotFound);
        if (request.Method == HttpMethod.Post || request.Method == HttpMethod.Put)
            Bills.Add(new(id ?? Id(), (string)body!["day"]!, (int)body["total"]!, (string)body["shop"]!, "fixture"));
        return Json(new { bills = Bills.OrderByDescending(bill => bill.day).ToArray() });
    }
}
