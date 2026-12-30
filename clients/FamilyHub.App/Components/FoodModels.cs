using System.Globalization;
using FamilyHub.Client.Core;
using Microsoft.Extensions.Localization;

namespace FamilyHub.App.Components;

// The food diary (29 Dec 2026, docs/plans/food). The server (music_web/food.py) keeps the foods and each person's days.
public static class FoodModels
{
    // Names, days and numbers follow the language chosen in the app, not the device's. FoodView sets it before its pages are drawn.
    public static CultureInfo Culture { get; set; } = GroceryModels.Words(false);

    // Values, Grams and Cost are those of Amount in the food's own unit: 1 piece, 4.8 l, 1 bowl. Id is null until the food is saved.
    public sealed record Food(string? Id, string Name, string Place, string Brand, string Icon, string Unit, double Amount, FoodValues Values, double? Grams, double? Cost, double Plants,
        bool About, bool Rough, bool Drink, bool Sweetened, string? Score = null, string? Hu = null, string? Recipe = null, string? Picture = null, Part[]? Parts = null)
    {
        public string Label => Hu is not null && Culture.TwoLetterISOLanguageName == "hu" ? Hu : Name;
        public FoodValues Of(double amount) => Values * (amount / Amount);
        public double? CostOf(double amount) => Cost * (amount / Amount);

        // A combined food with other amounts of its parts. The server (music_web/food_sets.py) works it out the same way when it is saved.
        public Food With(IReadOnlyList<double> amounts)
        {
            Part[] parts = [.. (Parts ?? []).Select((part, index) => part with { Amount = amounts[index] })];
            var eaten = parts.Where(part => part.Amount > 0).ToArray();
            double? Sum(Func<Part, double?> read) => eaten.Aggregate((double?)0, (sum, part) => sum + read(part));
            var values = eaten.Aggregate(FoodValues.None, (sum, part) => sum + part.Food.Of(part.Amount));
            return this with
            {
                Parts = parts, Amount = 1, Cost = Sum(part => part.Food.CostOf(part.Amount)), Grams = Sum(part => part.Food.Grams * part.Amount / part.Food.Amount), About = eaten.Any(part => part.Food.About),
                Score = FoodDiary.Letter(eaten.Select(part => (part.Food.Score, part.Food.Of(part.Amount).Kcal))),
                Values = values with { Sugar = Sum(part => part.Food.Of(part.Amount).Sugar), Saturated = Sum(part => part.Food.Of(part.Amount).Saturated), Fibre = Sum(part => part.Food.Of(part.Amount).Fibre), Salt = Sum(part => part.Food.Of(part.Amount).Salt) }
            };
        }
    }

    // A food inside a combined one, and how much of it.
    public sealed record Part(Food Food, double Amount);

    // A food in a meal. At keeps the order in which they were added.
    public sealed record Eaten(string Id, string Meal, Food Food, double Amount, bool Planned, long At)
    {
        public FoodValues Values => Food.Of(Amount);
    }

    // A food on its way into a meal. Parts are the amounts chosen in a combined one.
    public sealed record Pick(Food Food, double Amount, double[]? Parts = null);

    public sealed record DayResponse(string Day, Eaten[] Entries);
    public sealed record EntriesResponse(Eaten[] Entries);
    public sealed record FoodsResponse(Food[] Foods, Dictionary<string, string[]>? Usual = null);
    public sealed record FoodResponse(Food Food);
    public sealed record CombinedResponse(Food Food, Eaten[] Entries);
    public sealed record FoundResponse(Food[] Foods, int Unread);
    public sealed record MonthDay(double Kcal, double Protein, double Carbs, double Fat, double? Quality);
    public sealed record MonthResponse(Dictionary<DateOnly, MonthDay> Days);

    // Labels are catalogue keys. Add is the title and the button of a meal's add screen.
    public static readonly (string Id, string Label, string Add)[] Meals =
    [
        ("breakfast", "Breakfast", "Add to breakfast"), ("lunch", "Lunch", "Add to lunch"), ("snack", "Snack", "Add to snack"),
        ("dinner", "Dinner", "Add to dinner"), ("extras", "Extras", "Add to extras")
    ];

    public static string AddTo(string meal) => Meals.First(entry => entry.Id == meal).Add;

    // Icon is the picture of the place, one of wwwroot/food.
    public static readonly (string Id, string Label, string Icon)[] Places =
    [
        ("home", "Homemade", "stew"), ("fastfood", "Fast food", "burger"), ("drinks", "Drinks", "lemon-soda"), ("shop", "From the shop", "banana"),
        ("bakery", "Bakery", "croissant"), ("sweets", "Sweets", "cake"), ("supplements", "Supplements", "protein-powder"), ("cinema", "Cinema", "popcorn"),
        ("restaurant", "Restaurant", "plate")
    ];

    public static string PlaceLabel(string id) => id == "recipes" ? "Our recipes" : Places.FirstOrDefault(place => place.Id == id).Label ?? "Homemade";

    // One and several of each unit, as catalogue keys.
    public static readonly Dictionary<string, (string Name, string One, string Many)> Units = new()
    {
        ["piece"] = ("Piece", "{0} piece", "{0} pieces"), ["portion"] = ("Portion", "{0} portion", "{0} portions"), ["bowl"] = ("Bowl", "{0} bowl", "{0} bowls"),
        ["slice"] = ("Slice", "{0} slice", "{0} slices"), ["cup"] = ("Cup", "{0} cup", "{0} cups"), ["glass"] = ("Glass", "{0} glass", "{0} glasses"),
        ["can"] = ("Can", "{0} can", "{0} cans"), ["bottle"] = ("Bottle", "{0} bottle", "{0} bottles"), ["scoop"] = ("Scoop", "{0} scoop", "{0} scoops"),
        ["spoon"] = ("Spoon", "{0} spoon", "{0} spoons"), ["g"] = ("g", "{0} g", "{0} g"), ["ml"] = ("ml", "{0} ml", "{0} ml"), ["dl"] = ("dl", "{0} dl", "{0} dl"), ["l"] = ("l", "{0} l", "{0} l")
    };

    public static bool Measured(string unit) => unit is "g" or "ml" or "dl" or "l";

    public static string Number(double value) => value.ToString("0.##", Culture);

    public static string AmountOf(IStringLocalizer L, string unit, double amount) => Units.TryGetValue(unit, out var name) ? L[amount == 1 ? name.One : name.Many, Number(amount)].Value : Number(amount);

    // "4,8" and "4.8" are the same amount; null when it is none.
    public static double? Typed(string? text) =>
        double.TryParse((text ?? "").Trim().Replace(',', '.'), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var value) && value is >= 0 and <= 10000 ? value : null;

    public static string Kcal(IStringLocalizer L, double value) => L["{0} kcal", Math.Round(value).ToString("N0", Culture)].Value;

    public static string KcalOf(IStringLocalizer L, Food food, double amount) => food.About ? L["about {0}", Kcal(L, food.Of(amount).Kcal)].Value : Kcal(L, food.Of(amount).Kcal);

    public static string Grams(double value) => value is > 0 and < 10 ? value.ToString("0.#", Culture) : Math.Round(value).ToString("0", Culture);

    public static string Macros(IStringLocalizer L, FoodValues values) => L["{0} g protein, {1} g carbs, {2} g fat", Grams(values.Protein), Grams(values.Carbs), Grams(values.Fat)].Value;

    // "3 strips" for 285 kcal is saved as one strip, so the next time each tap adds one. Litres and grams stay as they were eaten.
    public static Pick Single(Food food)
    {
        if (Measured(food.Unit) || food.Amount is 1 or <= 0) return new(food, food.Amount);
        double? Part(double? value) => value is { } whole ? Math.Round(whole / food.Amount, 2) : null;
        var values = food.Values;
        return new(food with
        {
            Amount = 1, Grams = Part(food.Grams), Cost = Part(food.Cost),
            Values = new(Part(values.Kcal)!.Value, Part(values.Protein)!.Value, Part(values.Carbs)!.Value, Part(values.Fat)!.Value, Part(values.Sugar), Part(values.Saturated), Part(values.Fibre), Part(values.Salt))
        }, food.Amount);
    }

    public static bool Same(Food left, Food right) => left.Place == right.Place && left.Unit == right.Unit
        && GroceryModels.Fold(left.Brand) == GroceryModels.Fold(right.Brand) && (GroceryModels.Fold(left.Name) == GroceryModels.Fold(right.Name) || left.Hu is not null && GroceryModels.Fold(left.Hu) == GroceryModels.Fold(right.Name));

    // Every word typed is somewhere in the food's names, its brand or its place.
    public static IEnumerable<Food> Find(IStringLocalizer L, IEnumerable<Food> foods, string text)
    {
        var words = GroceryModels.Fold(text).Split([' ', ',', ':'], StringSplitOptions.RemoveEmptyEntries).Where(word => !double.TryParse(word, out _)).ToArray();
        return words.Length == 0 ? [] : foods.Where(food => GroceryModels.Fold($"{food.Name} {food.Hu} {food.Brand} {L[PlaceLabel(food.Place)].Value}") is var name && words.All(word => name.Contains(word)))
            .OrderBy(food => GroceryModels.Fold(food.Label).StartsWith(words[0]) ? 0 : 1).ThenBy(food => food.Label, StringComparer.CurrentCultureIgnoreCase);
    }

    public static readonly string[] Letters = ["A", "B", "C", "D", "E"];
}
