using System.Globalization;
using System.Text;

namespace FamilyHub.Client.Core;

/// <summary>Draws a recipe's step from above (1 Jan 2027): a pan, pot, oven tray, bowl, board or plate with the step's foods in it.
/// The server names place and foods (music_web/recipe_steps.py); a new food needs one line here. Every drawing stands alone as an
/// SVG with plain colours only, because the shared picture and PDF draw the same text on a canvas.</summary>
public static class RecipeArt
{
    // A food lies there as a few large pieces or as many small ones. Board is how many of them make a pile on the board.
    private sealed record Food(string Raw, string Cooked, int Count, int Board, bool Large = false, double Size = 1);

    private static Food Bits(int count, string raw, string? cooked = null, double size = 1) => new(raw, cooked ?? raw, count, Math.Max(3, count / 2), false, size);
    private static Food Large(int count, string raw, string? cooked = null, double size = 1) => new(raw, cooked ?? raw, count, 2, true, size);

    private static string P(string path, string fill) => $"<path d=\"{path}\" fill=\"{fill}\"/>";
    private static string Line(string path, string colour, double width = 2) => $"<path d=\"{path}\" stroke=\"{colour}\" stroke-width=\"{N(width)}\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>";
    private static string Dot(double radius, string fill, double x = 0, double y = 0) => $"<circle cx=\"{N(x)}\" cy=\"{N(y)}\" r=\"{N(radius)}\" fill=\"{fill}\"/>";
    private static string Oval(double rx, double ry, string fill, double x = 0, double y = 0) => $"<ellipse cx=\"{N(x)}\" cy=\"{N(y)}\" rx=\"{N(rx)}\" ry=\"{N(ry)}\" fill=\"{fill}\"/>";

    private const string Meat = "M-34 2C-35-12-20-20-4-19 12-19 22-12 32-6 38-2 36 5 29 6 18 8 12 17-4 18-20 19-33 14-34 2Z";
    private const string Seared = "M-27 1C-27-9-16-14-4-13 8-13 15-8 20-5 12-3 8-6-2-5-14-4-18 8-27 1Z";
    private const string Drum = "M-30-2C-30-16-14-22 0-18 12-15 16-6 24-5L34-9C39-10 41-5 38-2 41 1 39 7 34 5L24 4C15 6 12 15 0 17-16 20-30 12-30-2Z";
    private const string Block = "M-9-8L8-9 10 7-8 9Z";
    private const string Wedge = "M-15 4C-10-9 8-11 16-3 9 7-8 10-15 4Z";

    private static readonly Dictionary<string, Food> Foods = new()
    {
        ["fillet"] = Large(4, P(Meat, "#f0b9a6") + Line("M-22-8Q-8-15 6-13", "#fbe0d6", 2.5), P(Meat, "#dda257") + P(Seared, "#b87430") + Line("M-22-9Q-10-16 4-14", "#ffe3ad", 2.5)),
        ["leg"] = Large(4, P(Drum, "#f2c0a8") + Line("M-20-9Q-8-15 4-11", "#fde4d8", 2.5), P(Drum, "#cf8638") + Line("M-20-9Q-8-15 4-11", "#f4c983", 2.5) + Oval(5, 4, "#f3e6d2", 35, -2)),
        ["meat"] = Bits(13, P(Block, "#c4473f") + Line("M-5-3L4-4", "#eba9a0", 1.6), P(Block, "#7d4426") + Line("M-5-4L4-5", "#b5774e", 1.6)),
        ["mince"] = Bits(46, P("M-5-2L0-5 5-2 4 4-3 5Z", "#d9776c"), P("M-5-2L0-5 5-2 4 4-3 5Z", "#8a5231"), .95),
        ["meatball"] = Bits(10, Dot(11, "#d9776c"), Dot(11, "#8d4f2a") + Oval(4, 2.5, "#c08353", -3, -5)),
        ["sausage"] = Bits(12, Dot(9, "#a93a26") + Dot(6.5, "#cf5f42") + Dot(1.2, "#f2c6b0", -2, -2) + Dot(1.2, "#f2c6b0", 3, 1) + Dot(1.1, "#f2c6b0", -1, 3)),
        ["bacon"] = Bits(16, P("M-9-4L8-5 9 4-8 5Z", "#c8473d") + Line("M-7-1L7-2", "#f8d9cb", 2.6), P("M-9-4L8-5 9 4-8 5Z", "#9c3b22") + Line("M-7-1L7-2", "#e8b27e", 2.4)),
        ["ham"] = Large(3, P("M-28-14Q0-22 27-12 31 6 20 17-6 21-25 14-33 0-28-14Z", "#f0a3a4") + Line("M-20-9Q0-15 20-8", "#fbd2d0", 2.5)),
        ["fish"] = Large(3, P(Meat, "#f6ddd0") + Line("M-20-4Q-6-10 8-8M-18 5Q-2 0 14 1", "#e2b6a4"), P(Meat, "#ecc98c") + Line("M-20-4Q-6-10 8-8M-18 5Q-2 0 14 1", "#b9853f")),
        ["tuna"] = Bits(16, P("M-8-4L3-7 9 0 2 6-7 4Z", "#d9a58c") + Line("M-4-2L4-3M-3 2L4 1", "#b97c62", 1.3)),
        ["egg"] = Large(5, P("M-17 2C-17-9-6-14 5-13 15-11 20-4 19 3 17 12 6 15-4 14-12 13-17 9-17 2Z", "#e9c29b") + Oval(5, 3, "#f8e3cd", -5, -6)),
        ["boiled"] = Large(4, P("M-17 2C-17-9-6-14 5-13 15-11 20-4 19 3 17 12 6 15-4 14-12 13-17 9-17 2Z", "#fffaf0") + Dot(7.5, "#f6b52e", 2, 0)),
        ["friedegg"] = Large(3, P("M-24-4C-22-20-4-16 6-20 20-22 29-8 24 3 24 18 6 15-4 20-18 22-29 10-24-4Z", "#fffaf0") + Dot(9, "#f6ac22") + Oval(3, 2, "#ffe09a", -3, -4)),
        ["scrambled"] = Bits(22, P("M-11-3Q-6-11 3-8 13-8 11 1 10 9 0 7-10 9-11-3Z", "#f7cf4d") + Line("M-6-3Q0-7 6-3", "#fce79a")),
        ["omelette"] = Large(2, P("M-42 8Q-40-22 0-24 40-22 42 8 20 18 0 17-22 18-42 8Z", "#f4c843") + Line("M-30 0Q0-14 30 0", "#d99a2b", 3), size: 1.1),
        ["cheese"] = Bits(40, Line("M-5 0L5-1", "#ffe08a", 2.6)),
        ["feta"] = Bits(12, P(Block, "#fdfbf3") + Line("M-5 6L7 5", "#d9d4c4", 1.6)),
        ["curd"] = Bits(40, P("M-5-2Q-1-6 4-3 7 2 2 5-5 5-5-2Z", "#fdf9ec")),
        ["butter"] = Large(1, P("M-16-9L14-12 17 7-13 11Z", "#ffe27a") + Line("M-12-5L12-8", "#fff4bf")),
        ["cream"] = Large(1, P("M-26 2C-28-14-12-20 2-17 16-20 30-8 25 5 22 18 4 17-4 18-16 20-26 14-26 2Z", "#fffdf6") + Line("M-12 3Q-8-9 4-7 13-3 6 4 0 7-2 1", "#dfd8c6")),
        ["tomato"] = Bits(13, Dot(10.5, "#d8392b") + Dot(8, "#ee6450") + P("M-1-6Q-5-5-5-1L-1-1ZM1-6Q5-5 5-1L1-1ZM-1 6Q-5 5-5 1L-1 1ZM1 6Q5 5 5 1L1 1Z", "#f9b08d")),
        ["dried"] = Bits(14, P("M-11-3Q0-9 11-2 12 3 8 4 0-1-9 4-13 2-11-3Z", "#b3261e") + Line("M-7-2Q0-5 7-1", "#e8604f", 1.6)),
        ["onion"] = Bits(18, Line("M-8 4Q-7-7 3-7 9-5 8 3M-4 4Q-3-3 2-3 5-2 4 2", "#f3ead2", 2.4), Line("M-8 4Q-7-7 3-7 9-5 8 3M-4 4Q-3-3 2-3 5-2 4 2", "#e6b566", 2.4)),
        ["redonion"] = Bits(14, Line("M-8 4Q-7-7 3-7 9-5 8 3", "#9c3f78", 2.8) + Line("M-4 4Q-3-3 2-3 5-2 4 2", "#e3b5d2", 2.2)),
        ["garlic"] = Bits(20, P("M-4-2L3-4 5 2-2 4Z", "#fff3cf"), P("M-4-2L3-4 5 2-2 4Z", "#f0cf86")),
        ["pepper"] = Bits(15, Line("M-10 4Q-4-8 9-4", "#5d9f3b", 5) + Line("M-8 2Q-3-7 7-4", "#a9d36e", 1.6), Line("M-10 4Q-4-8 9-4", "#85a23f", 5) + Line("M-8 2Q-3-7 7-4", "#c9d78a", 1.6)),
        ["redpepper"] = Bits(14, Line("M-10 4Q-4-8 9-4", "#cf2f25", 5) + Line("M-8 2Q-3-7 7-4", "#f38a76", 1.6)),
        ["stuffed"] = Large(4, P("M-28 0C-28-15-12-17 0-16 16-17 27-9 27 0 27 10 16 17 0 16-14 17-28 14-28 0Z", "#a4bb55") + Oval(8, 11, "#8a5231", 20, 0) + Line("M-18-7Q-6-12 6-10", "#d3e092", 2.5)),
        ["carrot"] = Bits(13, Dot(8.5, "#ee8427") + Dot(4, "#f8ad5c")),
        ["root"] = Bits(10, P("M-8-6L7-8 9 6-7 8Z", "#f4ead0") + Line("M-4-3L4-4", "#dbcba2", 1.5)),
        ["potato"] = Bits(13, P(Wedge, "#f3d98f") + Line("M-15 4C-8 10 9 7 16-3", "#b98a4b"), P(Wedge, "#e9b94f") + Line("M-15 4C-8 10 9 7 16-3", "#a9692b")),
        ["mash"] = Large(2, P("M-34 4C-36-12-20-22-4-20 14-24 36-12 33 4 31 19 10 21-4 20-20 22-33 18-34 4Z", "#f8e2a0") + Line("M-20 2Q-10-10 2-2 12-10 20 0", "#e2c069", 3)),
        ["leaf"] = Bits(13, P("M-15 2Q-16-10-5-9 0-16 8-9 18-9 15 2 12 11 0 9-13 12-15 2Z", "#8cc152") + Line("M-9 2Q0-3 10 0M0-8V7", "#d6efae", 1.6)),
        ["herb"] = Bits(11, P("M-9 0Q-3-8 9 0-3 8-9 0Z", "#4f9a3c") + Line("M-7 0H7", "#a9d68c", 1.1)),
        ["broccoli"] = Bits(10, P("M-2 3L-3 13H4L3 3Z", "#a8c97a") + Dot(7, "#4d8f3a", -6, 0) + Dot(7, "#4d8f3a", 6, 0) + Dot(8, "#5fa548", 0, -5)),
        ["pea"] = Bits(50, Dot(4.8, "#74b842") + Dot(1.5, "#c3e69a", -1.4, -1.6)),
        ["corn"] = Bits(38, P("M-4-3Q0-6 4-3L3 4H-3Z", "#f8ca35")),
        ["bean"] = Bits(22, P("M-8 0C-8-7 0-7 2-5 8-6 10 2 5 5 0 7-8 7-8 0Z", "#e7d2a4") + Line("M-4-2Q0-4 4-2", "#fbf1d6", 1.5)),
        ["redbean"] = Bits(24, P("M-8 0C-8-7 0-7 2-5 8-6 10 2 5 5 0 7-8 7-8 0Z", "#8a2b2b") + Line("M-4-2Q0-4 4-2", "#cf7a72", 1.5)),
        ["lentil"] = Bits(70, Oval(4, 3, "#9b7a3c") + Oval(1.6, 1, "#c9ab6c", -1, -1)),
        ["mushroom"] = Bits(13, P("M-12-1C-11-13 11-13 12-1 10 3 5 2 4 2L4 11H-4L-4 2C-6 2-11 3-12-1Z", "#ecdcc3") + Line("M-8-2Q0 1 8-2", "#b79a76", 1.8), P("M-12-1C-11-13 11-13 12-1 10 3 5 2 4 2L4 11H-4L-4 2C-6 2-11 3-12-1Z", "#c99a62") + Line("M-8-2Q0 1 8-2", "#8b5d2f", 1.8)),
        ["cucumber"] = Bits(13, Dot(10.5, "#4d8f3a") + Dot(8.8, "#dcefb8") + Dot(1.2, "#a9c97d", -3, -1) + Dot(1.2, "#a9c97d", 3, -2) + Dot(1.2, "#a9c97d", 0, 3)),
        ["pumpkin"] = Bits(14, P(Block, "#f09a36") + Line("M-5-4L5-5", "#fbc77d", 1.8), size: 1.15),
        ["rice"] = Bits(110, Oval(4.2, 1.9, "#fffdf5")),
        ["pasta"] = Bits(26, P("M-13-4L10-4 14 4-9 4Z", "#f0c766") + Line("M-9-1H11M-8 1.8H12", "#cf9a35", 1) + Oval(2, 3.6, "#a8741f", 11.5, 0)),
        ["sheets"] = Large(4, P("M-30-17L29-19 31 16-28 18Z", "#f6dc93") + Line("M-22-10L22-12M-21 0L23-1M-20 10L23 9", "#dcb357", 1.8), P("M-30-17L29-19 31 16-28 18Z", "#eebd55") + Line("M-22-10L22-12M-21 0L23-1M-20 10L23 9", "#c98a2c", 1.8)),
        ["spaghetti"] = Bits(20, Line("M-34 6Q-16-16 4-2T36-8", "#f3cf74", 3.2) + Line("M-30 14Q-8-4 10 8T34 4", "#dfb04a", 3.2), size: .74),
        ["dumpling"] = Bits(30, P("M-8-1Q-5-7 2-5 9-5 8 1 6 7-1 5-9 6-8-1Z", "#f8e6b5") + Line("M-4-1Q0-4 4-2", "#e0c27a", 1.3)),
        ["bread"] = Large(3, P("M-22-14Q-28-24-10-23H12Q28-24 22-13L21 16Q20 21 15 21H-15Q-20 21-21 16Z", "#c98a43") + P("M-18-12Q-22-19-9-19H11Q22-19 18-11L17 14Q17 17 13 17H-13Q-17 17-17 14Z", "#f8e1b2"), P("M-22-14Q-28-24-10-23H12Q28-24 22-13L21 16Q20 21 15 21H-15Q-20 21-21 16Z", "#a9652a") + P("M-18-12Q-22-19-9-19H11Q22-19 18-11L17 14Q17 17 13 17H-13Q-17 17-17 14Z", "#e8b565")),
        ["tortilla"] = Large(1, Dot(54, "#f6e2b4") + Dot(4, "#d9a860", -20, -12) + Dot(5, "#d9a860", 14, 20) + Dot(3, "#d9a860", 24, -16) + Dot(3, "#d9a860", -14, 24)),
        ["pancake"] = Large(1, Dot(58, "#e9b55c") + Dot(50, "#f4cf80") + Oval(12, 7, "#dc9f44", -16, -14) + Oval(10, 7, "#dc9f44", 18, 8) + Oval(8, 5, "#dc9f44", -8, 24)),
        ["pancakes"] = Large(3, P("M-44-9Q0-17 44-9 50 0 44 9 0 15-44 9-50 0-44-9Z", "#f0c26c") + Line("M-34-3Q0-10 34-3", "#d5963d", 2.6) + Oval(4, 7, "#b9302f", 43, 0), size: .95),
        ["oats"] = Bits(70, Oval(5, 3.4, "#ecd3a0") + Line("M-3 0H3", "#c9a668", 1)),
        ["crumbs"] = Bits(60, P("M-2-2L2-2 2 2-2 2Z", "#dba75a")),
        ["flour"] = Large(1, P("M-26 2C-28-14-12-20 2-17 16-20 30-8 25 5 22 18 4 17-4 18-16 20-26 14-26 2Z", "#fffefa") + Line("M-14-2Q-4-10 8-6", "#e3ded2")),
        ["sugar"] = Bits(40, P("M-1.8-1.8H1.8V1.8H-1.8Z", "#ffffff")),
        ["paprika"] = Bits(70, Dot(1.7, "#c5351f")), ["curry"] = Bits(70, Dot(1.7, "#dc9a12")), ["spice"] = Bits(40, Dot(1.5, "#57402f")),
        ["apple"] = Bits(10, P("M-14-5Q0-17 14-5 11 9 0 11-11 9-14-5Z", "#fbf1cf") + Line("M-14-5Q0-17 14-5", "#cf3b33", 3)),
        ["pear"] = Bits(10, P("M-15 0Q-12-12 3-7 15-6 15 0 15 6 3 7-12 12-15 0Z", "#fbf3d3") + Line("M-15 0Q-12-12 3-7 15-6 15 0", "#a9b83d", 3)),
        ["banana"] = Bits(13, Dot(10.5, "#f6e3a0") + Dot(8, "#fdf3c9") + Dot(1, "#a98443", -2, -1) + Dot(1, "#a98443", 2, -1) + Dot(1, "#a98443", 0, 2)),
        ["orange"] = Bits(10, P("M-14-3Q0-16 14-3 8 9 0 9-8 9-14-3Z", "#f59a23") + Line("M-5-4L-3 5M5-4L3 5M0-7V6", "#fcc878", 1.5)),
        ["lemon"] = Bits(3, Dot(16, "#f3c623") + Dot(13, "#fff3b8") + P("M0-2L-4-11Q0-13 4-11ZM0 2L-4 11Q0 13 4 11ZM2 0L11-4Q13 0 11 4ZM-2 0L-11-4Q-13 0-11 4Z", "#f7d750")),
        ["berry"] = Bits(26, Dot(7, "#3d4f94") + Dot(2.6, "#7d8fd0", -2, -2)), ["redberry"] = Bits(18, Dot(7.5, "#cf2f3c") + Dot(2.4, "#f59a9a", -2, -3)),
        ["nut"] = Bits(24, Oval(7, 4.6, "#c98d4b") + Line("M-4-1Q0-3 4-1", "#efcb94", 1.5)),
        ["honey"] = Large(1, Line("M-44-6Q-24-28-8-4T26-10 44 8", "#e79a14", 6) + Line("M-30 20Q-8 4 12 18T40 24", "#f3b63a", 5)), ["jam"] = Bits(8, P("M-10 0Q-9-10 2-8 12-7 10 2 7 9-2 8-11 8-10 0Z", "#b9302f")),
        ["chocolate"] = Bits(14, P("M-7-7H7V7H-7Z", "#5f3721") + Line("M-4-4H4", "#96633f", 1.5)),
        ["mustard"] = Large(1, Line("M-22 4Q-14-12-4 2T14 0 24-4", "#e0aa1e", 6)), ["soy"] = Bits(7, Oval(9, 6, "#4b2817")),
        ["other"] = Bits(12, P("M-9-6Q0-11 9-5 12 4 5 8-6 10-10 4Z", "#d9b98a") + Line("M-5-4Q0-7 5-4", "#f3dfbd", 1.5))
    };

    // Foods that are drawn as what fills the pan or the pot.
    private static readonly HashSet<string> Liquid = ["milk", "stock", "broth", "tomatosauce", "batter", "puree", "oil"];

    private static string N(double value) => Math.Round(value, 1).ToString(CultureInfo.InvariantCulture);

    /// <summary>The drawing as an SVG, with the foods in raw as they were before cooking. A food nobody has drawn shows as a plain piece.</summary>
    public static string Draw(string place, IReadOnlyList<string> foods, IReadOnlyCollection<string> raw)
    {
        var svg = new StringBuilder("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"-16 0 266 200\" width=\"266\" height=\"200\">");
        svg.Append(place switch
        {
            "pan" => "<rect x=\"166\" y=\"88\" width=\"82\" height=\"24\" rx=\"12\" fill=\"#55555c\"/><rect x=\"222\" y=\"95\" width=\"16\" height=\"10\" rx=\"5\" fill=\"#8d8d95\"/>" + Dot(92, "#6a6a72", 100, 100) + Dot(86, "#29292d", 100, 100) + Dot(78, "#37373c", 100, 100),
            "oven" => "<rect x=\"-14\" y=\"22\" width=\"228\" height=\"156\" rx=\"22\" fill=\"#77777f\"/><rect x=\"-6\" y=\"30\" width=\"212\" height=\"140\" rx=\"16\" fill=\"#3d3d43\"/>",
            "board" => "<rect x=\"-14\" y=\"26\" width=\"228\" height=\"152\" rx=\"20\" fill=\"#8f5f34\"/><rect x=\"-14\" y=\"20\" width=\"228\" height=\"152\" rx=\"20\" fill=\"#cb9257\"/>" + Line("M4 52H190M10 84H204M0 116H180M14 146H206", "#b67c45"),
            "bowl" => Dot(92, "#c9d3df", 100, 100) + Dot(86, "#eef2f6", 100, 100) + Dot(76, "#dbe3ec", 100, 100),
            "plate" => Dot(92, "#cfcfd6", 100, 100) + Dot(90, "#f6f6f8", 100, 100) + Dot(68, "#e6e6eb", 100, 100) + Dot(66, "#fbfbfc", 100, 100),
            _ => "<rect x=\"-8\" y=\"82\" width=\"216\" height=\"36\" rx=\"16\" fill=\"#8d939b\"/>" + Dot(92, "#cfd4da", 100, 100) + Dot(84, "#8d939b", 100, 100) + Dot(79, "#a5abb3", 100, 100)
        });
        if (Fill(place, foods) is { } fill)
        {
            svg.Append(place == "oven" ? $"<rect x=\"2\" y=\"38\" width=\"196\" height=\"124\" rx=\"12\" fill=\"{fill.Ground}\"/>" : Dot(place == "bowl" ? 74 : 76, fill.Ground, 100, 100));
            svg.Append("<g opacity=\".75\">").Append(Line("M48 84Q70 50 112 50M60 146Q96 168 138 142", fill.Light, 5)).Append("</g>");
        }
        else if (place == "pan" && foods.Contains("oil"))
            svg.Append("<g opacity=\".45\">").Append(Oval(60, 50, "#d9a92f", 94, 104)).Append(Line("M52 88Q66 62 100 62", "#ffe9a0", 4)).Append("</g>");

        var shown = foods.Where(food => !Liquid.Contains(food)).Select(food => (Name: As(food, place, foods), Raw: raw.Contains(food))).Where(food => food.Name.Length > 0).DistinctBy(food => food.Name)
            .Select(food => (Foods.GetValueOrDefault(food.Name) ?? Foods["other"]) is var known && food.Raw ? known with { Cooked = known.Raw } : known).ToArray();
        var chance = new Chance(shown.Length * 31 + place.Length);
        if (place == "board") Piles(svg, shown, chance);
        else Together(svg, shown, place, chance);
        return svg.Append("</svg>").ToString();
    }

    // The same egg is whole in water, beaten in a bowl, set in a pan and cut on a plate.
    private static string As(string food, string place, IReadOnlyList<string> foods) => (food, place) switch
    {
        ("egg", "pan") => "scrambled", ("egg", "bowl") => "", ("egg", "plate" or "oven") => "boiled",
        ("cream", "pan" or "pot") => "", ("cream", "bowl") when foods.Count > 1 && foods[0] == "cream" => "",
        ("flour", "pan" or "pot" or "bowl") => "", ("honey" or "mustard", "pot") => "",
        _ => food
    };

    // What everything lies in, and the lighter strokes on it; null for a dry place.
    private static (string Ground, string Light)? Fill(string place, IReadOnlyList<string> foods)
    {
        bool Any(params string[] names) => names.Any(foods.Contains);
        var cream = Any("cream", "milk");
        var red = Any("tomatosauce") || Any("tomato") && (place == "pot" || foods.Count > 2);
        var paprika = Any("paprika") && Any("leg", "meat", "potato", "pepper", "carrot", "fillet");
        switch (place)
        {
            case "pan" or "pot":
                if (Any("puree")) return ("#e98f35", "#f7c07e");
                if (Any("batter")) return ("#f6e0a6", "#fdf2d0");
                if (cream && (red || paprika || Any("dried"))) return ("#eeb487", "#fbdcbc");
                if (Any("curry") && Any("fillet", "meat", "cream")) return (cream ? "#eebb5c" : "#d79a2c", "#f8dc9a");
                if (cream) return ("#f7ead0", "#fffaf0");
                if (red) return ("#c94a30", "#ec8b6c");
                if (paprika) return ("#c1592e", "#e8976a");
                if (Any("stock", "broth")) return ("#dfac55", "#f6d796");
                if (Any("egg") && place == "pan" || place == "pan" || Any("oil")) return null;
                return ("#9ccbdc", "#e2f4fa");
            case "bowl":
                if (Any("batter")) return ("#f6e0a6", "#fdf2d0");
                if (Any("broth", "stock")) return ("#e2b04f", "#f8dd9c");
                if (Any("egg") && foods.Count < 4 && !Any("mince")) return ("#f6c945", "#fdeaa4");
                if (Any("milk") || foods is ["cream", ..]) return ("#fbf4e4", "#ffffff");
                return null;
            default: return null;
        }
    }

    // Piles side by side: one in the middle, two or three in a row, more in two rows.
    private static void Piles(StringBuilder svg, Food[] foods, Chance chance)
    {
        var columns = foods.Length <= 3 ? Math.Max(1, foods.Length) : (foods.Length + 1) / 2;
        var rows = foods.Length <= 3 ? 1 : 2;
        var scale = foods.Length switch { 1 => 1.15, 2 => .9, 3 => .72, 4 => .68, _ => .58 };
        for (var i = 0; i < foods.Length; i++)
        {
            var row = i / columns;
            var here = row == 0 ? columns : foods.Length - columns;
            var (x, y) = (100 - 104 + 208 * (i % columns + .5) / here, 96 - 70 + 140 * (row + .5) / rows);
            var count = foods.Length == 1 ? foods[i].Count / (foods[i].Large ? 1 : 1.4) : foods[i].Board;
            svg.Append($"<g transform=\"translate({N(x)} {N(y)}) scale({N2(scale)})\">");
            Scatter(svg, foods[i], (int)Math.Ceiling(count), foods.Length == 1 ? 52 : foods[i].Large ? 22 : 36, 0, chance, foods.Length == 1 ? .8 : 1);
            svg.Append("</g>");
        }
    }

    private static void Together(StringBuilder svg, Food[] foods, string place, Chance chance)
    {
        svg.Append(place == "oven" ? "<g transform=\"translate(100 100) scale(1.28 .84)\">" : "<g transform=\"translate(100 100)\">");
        var large = foods.Where(food => food.Large).ToArray();
        var small = foods.Where(food => !food.Large).ToArray();
        var radius = place switch { "plate" => 48, "bowl" => 58, _ => 60 };
        // A bed of small things first (rice, pasta), then the large pieces, then the rest over them.
        var bed = small.Where(food => food.Count > 24).ToArray();
        foreach (var food in bed) Scatter(svg, food, food.Count / (bed.Length > 1 ? 2 : 1), radius, chance.Next(360), chance, 1);
        var (slot, slots) = (0, Math.Min(5, large.Sum(food => food.Count)));
        for (var round = 0; slot < slots; round++)
            foreach (var food in large)
            {
                if (round >= food.Count || slot >= slots) continue;
                var (x, y, turn) = Place(slot++, slots, radius);
                Piece(svg, food, x, y, turn, slots == 1 ? 1 : slots > 4 ? .8 : .96);
            }
        var rest = small.Except(bed).ToArray();
        foreach (var food in rest) Scatter(svg, food, (int)Math.Ceiling(food.Count / (1 + .28 * (rest.Length - 1 + (large.Length > 0 ? 1.5 : 0)))), radius + 2, chance.Next(360), chance, 1);
        svg.Append("</g>");
    }

    // Fixed places for the large pieces, so they fill the round without covering each other.
    private static (double X, double Y, double Turn) Place(int slot, int slots, double radius)
    {
        if (slots == 1) return (0, 0, 0);
        var angle = Math.PI * 2 * slot / slots - 2.3;
        var far = radius * (slots == 2 ? .48 : slots == 3 ? .56 : .68);
        return (Math.Cos(angle) * far, Math.Sin(angle) * far, angle * 180 / Math.PI + 90 + (slot % 2 == 0 ? 12 : -14));
    }

    // Spread evenly like the seeds of a sunflower, each turned another way.
    private static void Scatter(StringBuilder svg, Food food, int count, double radius, double start, Chance chance, double scale)
    {
        for (var i = 0; i < count; i++)
        {
            var angle = (start * Math.PI / 180) + i * 2.39996 + chance.Next(40) / 100.0;
            var far = count == 1 ? 0 : radius * Math.Sqrt((i + .5) / count);
            Piece(svg, food, Math.Cos(angle) * far, Math.Sin(angle) * far, food.Large ? chance.Next(60) - 30 : chance.Next(360), scale);
        }
    }

    private static void Piece(StringBuilder svg, Food food, double x, double y, double turn, double scale)
    {
        var size = scale * food.Size;
        svg.Append($"<g transform=\"translate({N(x)} {N(y)}) rotate({Math.Round(turn)})").Append(size is > .99 and < 1.01 ? "" : $" scale({N2(size)})").Append("\">").Append(food.Cooked).Append("</g>");
    }

    private static string N2(double value) => Math.Round(value, 2).ToString(CultureInfo.InvariantCulture);

    // The same numbers on every device; the system's own random ones are not promised to be.
    private sealed class Chance(int seed)
    {
        private uint state = (uint)seed * 2654435761 + 12345;

        public int Next(int limit)
        {
            state = state * 1664525 + 1013904223;
            return (int)((state >> 8) % (uint)limit);
        }
    }
}
