using System.Net.Http;
using FamilyHub.Client.Core;
using static FamilyHub.App.Components.FoodPlanModels;
using static FamilyHub.App.Components.GroceryPriceModels;

namespace FamilyHub.App.Components;

// The family's week of meals. Every change answers with the whole week, and only the newest answer counts.
public partial class FoodView
{
    private const string PlanFailure = "The week could not be changed. Try again.", PlanGone = "This meal is no longer in the week.";
    private int planRun, needsRun;

    public DateOnly PlanDay { get; private set; } = Today;
    public MealWeek? Plan { get; private set; }
    public bool PlanFailed { get; private set; }
    public NeedsResponse? Needs { get; private set; }
    public HashSet<string> Working { get; } = []; // meals that are changing

    public string Lang => Language.Hungarian ? "hu" : "en";
    private string PlanQuery => $"from={Today:yyyy-MM-dd}&lang={Lang}";

    // The dinner's portions and those of the lunch it is eaten for again: one pot.
    public PlanMeal? Leftover(PlanMeal meal) => meal.Meal != "dinner" ? null : Plan?.Meals.FirstOrDefault(other => other.Cooked == meal.Day && other.Recipe == meal.Recipe);

    public async Task LoadPlan()
    {
        var run = ++planRun;
        var answer = await Read<MealWeek>("/api/plan?" + PlanQuery, own: false);
        if (run != planRun) return;
        PlanFailed = answer is null && Plan is null;
        if (answer is not null) Plan = answer;
        if (PlanDay < Today || PlanDay > Today.AddDays(6)) PlanDay = Today;
        await InvokeAsync(StateHasChanged);
        if (answer?.Meals.Length > 0) await LoadNeeds();
    }

    public async Task LoadNeeds()
    {
        var run = ++needsRun;
        var answer = await Read<NeedsResponse>("/api/plan/needs?" + PlanQuery, own: false);
        if (answer is null || run != needsRun) return;
        Needs = answer;
        await InvokeAsync(StateHasChanged);
    }

    // Someone else in the family may change the week, and new prices take a few minutes.
    private async Task RefreshPlan()
    {
        if (tab != "week" || !Session.UiActive || Working.Count > 0 || Filling) return;
        if (Shown.Kind == "week") await LoadPlan();
        else if (Shown.Kind == "needs" && Needs is { Fetching: true }) await LoadNeeds();
    }

    public async Task ChoosePlanDay(DateOnly day)
    {
        PlanDay = day;
        StateHasChanged();
        await Task.CompletedTask;
    }

    private async Task<bool> Change(HttpMethod method, string path, object? data, string failure = PlanFailure, string? gone = PlanGone, string? full = null)
    {
        ++planRun;
        if (await Send<MealWeek>(method, $"/api/plan{path}?{PlanQuery}", data, failure, gone, full) is not { } answer) { _ = LoadPlan(); return false; }
        ++planRun; // an answer that was asked for before this change is older
        Plan = answer;
        StateHasChanged();
        _ = LoadNeeds();
        return true;
    }

    public bool Filling { get; private set; }

    public async Task<bool> Fill(PlanSettings settings)
    {
        if (Filling) return false;
        Filling = true;
        StateHasChanged();
        var done = await Change(HttpMethod.Post, "/fill", new
        {
            settings = new { meals = settings.Meals, people = settings.People, goal = settings.Goal, again = settings.Again, leave_out = settings.LeaveOut },
            passed = Passed(TimeOnly.FromDateTime(DateTime.Now))
        }, "The week could not be filled. Try again.");
        Filling = false;
        StateHasChanged();
        return done;
    }

    // The next suggestion takes the dish's place at once.
    public async Task Swap(PlanMeal meal)
    {
        if (!Working.Add(meal.Id)) return;
        StateHasChanged();
        if (await Change(HttpMethod.Put, $"/meals/{meal.Id}", new { another = true }, full: "There is no other dish for this meal. Leave out fewer foods, or add a recipe in Groceries."))
            Announce(Plan?.Meals.FirstOrDefault(other => other.Id == meal.Id)?.Title ?? "");
        Working.Remove(meal.Id);
        StateHasChanged();
    }

    public Task<bool> ChangeMeal(string id, object change) => Change(HttpMethod.Put, $"/meals/{id}", change);

    public Task<bool> DropMeal(string id) => Change(HttpMethod.Delete, $"/meals/{id}", null);

    public Task<bool> AddMeal(DateOnly day, string meal, string recipe, int portions) => Change(HttpMethod.Post, "/meals", new { day = $"{day:yyyy-MM-dd}", meal, recipe, portions },
        gone: "This recipe was deleted.", full: "This meal already has four dishes.");

    public async Task<Idea[]?> Ideas(DateOnly day, string meal, string? current) =>
        (await Read<IdeasResponse>($"/api/plan/ideas?day={day:yyyy-MM-dd}&meal={meal}&current={current}&lang={Lang}", own: false))?.Ideas;

    // A tick means "at home" and belongs to the thing, in every recipe. It shows at once and goes back when it cannot be saved.
    public async Task MarkHome(Need need, bool home)
    {
        void Mark(bool here) => Needs = Needs is { } now ? now with { Needs = now.Needs.Select(row => row.Name == need.Name ? row with { Home = here } : row).ToArray() } : null;
        ++needsRun;
        Mark(home);
        StateHasChanged();
        if (await Send<GroceryModels.OkResponse>(HttpMethod.Put, "/api/recipes/home", new { name = need.Name, home }, "What is at home could not be saved. Try again.") is null)
        {
            Mark(!home);
            StateHasChanged();
            return;
        }
        await LoadPlan();
    }

    public async Task<int?> AddNeeds()
    {
        if (await Send<GroceryModels.AddRecipeResponse>(HttpMethod.Post, $"/api/plan/list?{PlanQuery}", new { }, "The ingredients could not be added. Try again.",
                full: "The list is full. Clear the basket first.") is not { } answer) return null;
        await LoadPlan();
        return answer.Added;
    }

    // What the rest costs where it is cheapest, and the names of those shops.
    public (string Shops, int Total)? Shopping
    {
        get
        {
            if (Needs?.Prices is not { Totals: [var one, ..] } prices || one.Total == 0) return null;
            var best = BestShops(prices);
            var names = best.Select(shop => ShopName(prices, shop)).ToArray();
            return (names.Length == 2 ? L["{0} and {1}", names[0], names[1]].Value : names[0], best.Length == 2 ? prices.Pair!.Total : one.Total);
        }
    }
}
