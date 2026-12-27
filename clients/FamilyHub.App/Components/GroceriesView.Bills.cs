using FamilyHub.Client.Core;
using static FamilyHub.App.Components.GroceryModels;

namespace FamilyHub.App.Components;

// What the shopping cost (27 Dec 2026): asked for after a trip, and kept by month.
public partial class GroceriesView
{
    private Bill[]? bills;

    public IReadOnlyList<Bill>? Bills => bills;
    public DateOnly Today => DateOnly.FromDateTime(DateTime.Now);
    public int SpentIn(DateOnly month) => (bills ?? []).Where(bill => bill.Day.Year == month.Year && bill.Day.Month == month.Month).Sum(bill => bill.Total);

    // The shops to choose from: the family's own, then where they paid before.
    public string[] BillShops => (prices is { Shops.Length: > 0 } ? prices.Shops.Select(shop => shop.Chain) : ["Aldi", "Auchan", "Lidl", "Penny", "Spar", "Tesco"])
        .Concat((bills ?? []).Select(bill => bill.Shop)).Where(shop => shop.Length > 0).Distinct().Take(8).ToArray();

    private async Task LoadBills()
    {
        if (await Send((api, token) => api.RequestJsonAsync<BillsResponse>(HttpMethod.Get, "/api/groceries/bills", cancellationToken: token, background: true), null) is not { } answer) return;
        bills = answer.Bills;
        await InvokeAsync(StateHasChanged);
    }

    public Task OpenSpending() => Open(new("spending", "", "gro-spending-open"), "gro-spending-title");

    public Task OpenBill(string id, string opener) => Open(new("bill", id, opener), "gro-bill-total");

    public async Task<bool> SaveBill(string id, int total, string shop, DateOnly day)
    {
        var bill = new { total, shop, day = day.ToString("O") };
        var answer = await Send((api, token) => api.RequestJsonAsync<BillsResponse>(id.Length > 0 ? HttpMethod.Put : HttpMethod.Post, "/api/groceries/bills" + (id.Length > 0 ? "/" + id : ""), bill, token),
            "The bill could not be saved. Try again.", gone: "This bill was already deleted.");
        if (answer is null) return false;
        bills = answer.Bills;
        await Back();
        await Tell(L["Bill saved"].Value);
        return true;
    }

    public async Task DeleteBill(string id)
    {
        var answer = await Send((api, token) => api.RequestJsonAsync<BillsResponse>(HttpMethod.Delete, $"/api/groceries/bills/{id}", null, token),
            "The bill could not be deleted. Try again.", gone: "This bill was already deleted.");
        if (answer is null) return;
        bills = answer.Bills;
        await Back("gro-bill-add");
        await Tell(L["Bill deleted"].Value);
    }
}
