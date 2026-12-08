using FamilyHub.Client.Core;

/// <summary>The body drawing: every muscle is drawn, stays inside the body, keeps clear of its neighbours and is big enough to tap.</summary>
internal static class MuscleDrawingChecks
{
    const int Scale = 2, W = MuscleShapes.Width * Scale, H = MuscleShapes.Height * Scale;
    // The figure is 560 px tall on a phone; a 24 px square there is this many square units of the drawing.
    const double PhoneScale = 560.0 / MuscleShapes.Height, TapArea = 24 * 24 / (PhoneScale * PhoneScale);

    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception("Muscle drawing: " + message); checks++; }
        var ids = MuscleMap.All.Select(muscle => muscle.Id).ToHashSet();
        foreach (var muscle in MuscleMap.All)
            Check(MuscleShapes.On(muscle.Front).Any(shape => shape.Muscle == muscle.Id), $"{muscle.Id} is drawn on the {(muscle.Front ? "front" : "back")}");

        var body = Mask(MuscleShapes.Silhouette);
        foreach (var front in new[] { true, false })
        {
            var side = front ? "front" : "back";
            var owner = new int[W * H];
            var shapes = MuscleShapes.On(front);
            for (var at = 0; at < shapes.Count; at++)
            {
                Check(ids.Contains(shapes[at].Muscle), $"{side} {shapes[at].Muscle} is a known muscle");
                int area = 0, outside = 0, shared = 0;
                var mask = Mask(shapes[at].Path);
                for (var pixel = 0; pixel < mask.Length; pixel++)
                {
                    if (!mask[pixel]) continue;
                    area++;
                    if (!body[pixel] || pixel % W >= W / 2) outside++;
                    if (owner[pixel] != 0) shared++; else owner[pixel] = at + 1;
                }
                Check(area > 0 && outside <= area * 0.01, $"{side} {shapes[at].Muscle} {at} stays inside the left half of the body ({outside} of {area} pixels outside)");
                Check(shared <= area * 0.01, $"{side} {shapes[at].Muscle} {at} keeps clear of its neighbours ({shared} of {area} pixels shared)");
            }
            foreach (var id in shapes.Select(shape => shape.Muscle).Distinct())
            {
                var (x, y) = MuscleShapes.Spot(id, front);
                var held = owner[(int)(y * Scale) * W + (int)(x * Scale)];
                Check(held != 0 && shapes[held - 1].Muscle == id, $"the {side} button of {id} sits on it");
            }
            foreach (var muscle in MuscleMap.All.Where(muscle => muscle.Front == front))
            {
                var mine = shapes.Where(shape => shape.Muscle == muscle.Id).Select(shape => MuscleShapes.Points(shape.Path)).ToList();
                var tap = 0;
                for (var y = 0; y < MuscleShapes.Height; y++)
                    for (var x = -20; x < MuscleShapes.Width / 2; x++)
                    {
                        var held = x < 0 ? 0 : owner[y * Scale * W + x * Scale];
                        if (held != 0 ? shapes[held - 1].Muscle == muscle.Id : mine.Any(points => Near(points, x, y, MuscleShapes.TapMargin))) tap++;
                    }
                Check(tap >= TapArea, $"{muscle.Id} can be tapped on a phone ({tap} of {TapArea:0} square units)");
            }
        }
        return checks;
    }

    static bool Near(List<(double X, double Y)> points, double x, double y, double distance)
    {
        if (x < points.Min(p => p.X) - distance || x > points.Max(p => p.X) + distance || y < points.Min(p => p.Y) - distance || y > points.Max(p => p.Y) + distance) return false;
        for (var at = 0; at < points.Count; at++)
        {
            var (a, b) = (points[at], points[(at + 1) % points.Count]);
            double dx = b.X - a.X, dy = b.Y - a.Y, length = dx * dx + dy * dy;
            var t = length == 0 ? 0 : Math.Clamp(((x - a.X) * dx + (y - a.Y) * dy) / length, 0, 1);
            if (Math.Pow(a.X + t * dx - x, 2) + Math.Pow(a.Y + t * dy - y, 2) <= distance * distance) return true;
        }
        return false;
    }

    /// <summary>The pixels a path covers (even-odd), at two pixels per unit.</summary>
    static bool[] Mask(string path)
    {
        var points = MuscleShapes.Points(path);
        var mask = new bool[W * H];
        for (var row = 0; row < H; row++)
        {
            var crossings = MuscleShapes.Crossings(points, (row + 0.5) / Scale).Select(x => x * Scale).ToList();
            for (var pair = 0; pair + 1 < crossings.Count; pair += 2)
                for (var column = Math.Max(0, (int)Math.Ceiling(crossings[pair] - 0.5)); column < Math.Min(W, crossings[pair + 1] - 0.5); column++)
                    mask[row * W + column] = true;
        }
        return mask;
    }
}
