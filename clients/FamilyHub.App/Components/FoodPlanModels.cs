using System.Text.Json.Serialization;
using static FamilyHub.App.Components.GroceryPriceModels;

namespace FamilyHub.App.Components;

// The family's week of meals (29 Dec 2026, docs/plans/food/week), as music_web/meal_plan_routes.py answers it.
public static class FoodPlanModels
{
    // Cooked is the day before when a lunch is that day's dinner again.
    public sealed record PlanMeal(string Id, DateOnly Day, string Meal, string Recipe, int Portions, int Added, string Title, string Picture, int? Kcal, PortionPrice? Price, DateOnly? Cooked = null);

    public sealed record PlanSettings(string[] Meals, int People, string Goal, bool Again, [property: JsonPropertyName("leave_out")] string[] LeaveOut);

    public sealed record MealWeek(PlanMeal[] Meals, [property: JsonPropertyName("to_add")] int ToAdd, PlanSettings Settings);

    public sealed record Idea(string Id, string Title, string Picture, int? Kcal, PortionPrice? Price, int? Minutes);
    public sealed record IdeasResponse(Idea[] Ideas);

    public sealed record Need(string Id, string Name, string Amount, DateOnly[] Days, bool Home, string Aisle);
    public sealed record NeedsResponse(
        Need[] Needs, long Revision, Shop[] Shops, bool Fetching, bool Failed, long? Updated,
        Dictionary<string, Dictionary<string, Offer>> Items, ShopTotal[] Totals, Pair? Pair)
    {
        [JsonIgnore] public PricesResponse Prices => new(Revision, Shops, Fetching, Failed, Updated, Items, Totals, Pair);
    }

    public static readonly (string Id, string Label)[] PlanMeals = [("breakfast", "Breakfast"), ("lunch", "Lunch"), ("dinner", "Dinner"), ("snack", "Snack")];
    public static readonly (string Id, string Label)[] Goals = [("price", "Low price"), ("variety", "Variety"), ("protein", "Protein")];
    // The server knows the foods behind these; anything else is a word someone typed.
    public static readonly (string Id, string Label)[] Kinds =
        [("fish", "Fish"), ("pork", "Pork"), ("beef", "Beef"), ("poultry", "Poultry"), ("mushrooms", "Mushrooms"), ("eggs", "Eggs"), ("milk", "Milk products"), ("nuts", "Nuts")];

    public static string MealLabel(string meal) => PlanMeals.FirstOrDefault(entry => entry.Id == meal).Label ?? "Dinner";

    // The meals of today that are over at this hour, so a week filled in the evening does not start with breakfast.
    public static string[] Passed(TimeOnly now) => new[] { ("breakfast", 10.5), ("lunch", 14.5), ("dinner", 20.5), ("snack", 21.5) }
        .Where(meal => now.ToTimeSpan().TotalHours >= meal.Item2).Select(meal => meal.Item1).ToArray();
}
