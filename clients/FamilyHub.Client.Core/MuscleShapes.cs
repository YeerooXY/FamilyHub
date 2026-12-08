using System.Globalization;
using System.Text.RegularExpressions;

namespace FamilyHub.Client.Core;

/// <summary>One shape of a muscle on the body drawing. A muscle can have several shapes, on one view or on both.</summary>
public sealed record MuscleShape(string Muscle, string Path);

/// <summary>
/// The body drawing: the left half of a front and a back view on a 360 x 800 grid, eight heads tall. The right half is the
/// same paths mirrored at x = 180. Paths use absolute M, L, C and Z only, so the geometry checks can read them. Muscles sit on
/// the silhouette with thin gaps between them; parts that are not scored (head, neck, hands, knees, shins, feet) are neutral.
/// </summary>
public static class MuscleShapes
{
    public const int Width = 360, Height = 800;
    /// <summary>How far past its edge a muscle still takes a tap, where no other muscle is.</summary>
    public const int TapMargin = 11;

    const string HeadLine = "M180 12C160 12 147 26 146 52C142 51 141 57 142 64C143 71 146 75 149 75C150 87 153 95 157 101";
    const string ShoulderLine = "C157 113 156 123 151 130C142 141 121 147 104 153C81 157 67 172 65 195C64 211 65 223 62 238";
    const string ArmLine = "C55 256 46 277 42 299C35 315 30 335 28 356C26 374 26 390 24 408";
    const string HandLine = "C19 418 14 429 12 441C10 453 10 463 12 472C13 477 18 477 19 472L20 462C20 470 20 478 22 483C24 487 28 486 28 481L29 464C29 471 29 476 31 480C34 483 37 480 37 475C37 466 39 458 41 450C42 446 43 443 44 441C45 447 47 452 50 450C54 446 54 436 52 428C50 420 48 416 47 410";
    const string SideLine = "C53 396 65 374 73 350C79 334 83 318 87 302C95 284 103 262 109 236C108 258 113 282 120 306C123 322 122 336 116 352C108 372 101 392 99 416";
    const string LegLine = "C94 452 96 494 104 530C109 556 115 572 115 590C108 612 101 640 104 668C107 700 120 726 125 748";
    const string FootLine = "C123 760 111 769 105 778C101 788 112 794 126 794C142 794 152 789 153 778C154 768 149 758 148 748C150 726 161 696 163 666C165 640 160 616 160 592C167 566 175 520 177 470L178 424L180 420Z";

    /// <summary>The outline of the left half, the same for both views.</summary>
    public const string Silhouette = HeadLine + ShoulderLine + ArmLine + HandLine + SideLine + LegLine + FootLine;

    /// <summary>Head shapes, lit from the middle so the two halves join without a seam: hair and face, or the back of the head.</summary>
    public static readonly IReadOnlyList<string> FrontHead =
    [
        "M180 15C162 15 149 28 149 50C149 54 150 58 151 61C152 51 155 43 161 38C167 40 174 41 180 41Z",
        "M180 44C174 44 168 43 162 41C156 47 153 55 153 65C153 79 157 91 165 100C170 105 175 107 180 107Z"
    ];

    public static readonly IReadOnlyList<string> BackHead = ["M180 15C162 15 149 28 149 52C149 70 152 87 159 98C166 103 173 105 180 105Z"];

    /// <summary>Neutral parts that give the figure its form without being a scored muscle.</summary>
    public static readonly IReadOnlyList<string> FrontDetails =
    [
        // Neck, hip tendon, kneecap, shin, foot and hand.
        "M159 106C161 124 167 141 177 159C169 157 163 151 159 143C157 132 158 118 159 106Z",
        "M163 108C168 112 173 113 178 113L178 150C171 138 166 124 163 108Z",
        "M134 576C127 581 125 591 129 601C135 608 144 607 148 600C151 590 149 581 144 576C141 573 137 573 134 576Z",
        "M123 608C120 630 121 660 126 690C129 710 132 728 135 744C139 742 141 736 141 728C142 698 143 662 146 632C147 622 147 614 146 608C139 613 130 613 123 608Z",
        "M128 752C124 764 115 772 110 781C114 789 126 790 136 789C144 788 149 785 149 778C149 768 146 760 145 752C139 749 133 749 128 752Z",
        "M27 412C22 422 17 432 16 443C16 451 19 456 24 457C31 458 36 454 38 446C40 436 43 424 43 414C38 410 32 409 27 412Z"
    ];

    public static readonly IReadOnlyList<string> BackDetails =
    [
        // Elbow, hollow of the knee, Achilles tendon with the heel, and hand.
        "M58 298C54 303 55 310 60 312C66 313 70 309 70 303C68 298 63 296 58 298Z",
        "M136 560C132 572 127 582 124 590C131 592 146 592 152 590C145 582 140 572 136 560Z",
        "M131 744C135 749 141 749 144 744C145 755 148 764 148 774C147 785 138 789 130 787C124 784 124 777 126 770C129 760 131 753 131 744Z",
        "M27 412C22 422 17 432 16 443C16 451 19 456 24 457C31 458 36 454 38 446C40 436 43 424 43 414C38 410 32 409 27 412Z"
    ];

    const string SideDelt = "M99 156C81 159 68 174 67 196C66 212 67 225 69 237C77 226 84 211 86 197C88 181 93 167 99 156Z";

    public static readonly IReadOnlyList<MuscleShape> Front =
    [
        new("traps-upper", "M154 132C146 143 127 149 109 154C126 159 146 160 165 157C159 150 156 141 154 132Z"),
        new("delt-side", SideDelt),
        new("delt-front", "M103 157C97 167 91 182 89 198C87 212 82 226 74 239C87 235 97 225 103 211C107 201 113 191 120 181C124 173 123 165 118 161C113 158 108 156 103 157Z"),
        new("chest-upper", "M177 164C160 162 140 162 123 164C127 171 126 178 122 185C117 192 112 199 107 206C126 196 152 188 177 187Z"),
        new("chest-mid", "M177 190C152 191 126 199 106 210C104 213 104 216 106 219C130 216 156 215 177 217Z"),
        new("chest-lower", "M177 220C156 218 131 219 107 222C112 238 130 249 150 249C164 249 174 243 177 234Z"),
        new("brachialis", "M67 241C59 258 50 277 46 297C46 305 50 309 56 307C60 297 63 285 66 273C69 261 73 251 76 241C74 238 69 238 67 241Z"),
        new("biceps", "M80 241C90 237 98 230 103 222C105 232 103 244 98 258C93 275 87 291 79 304C73 311 64 312 60 307C64 295 67 283 70 271C73 259 76 249 80 241Z"),
        new("triceps", "M106 229C107 243 103 263 95 282C92 290 89 296 86 301C84 298 86 293 88 287C95 271 102 250 106 229Z"),
        new("forearm-extensors", "M47 310C39 324 33 341 31 358C29 374 29 388 28 402C30 406 33 404 34 399C37 383 42 365 48 347C53 333 57 321 57 313C55 308 50 306 47 310Z"),
        new("forearm-flexors", "M61 315C59 331 53 347 47 363C42 377 38 391 36 404L39 407C45 391 54 373 60 355C66 340 70 328 73 314C69 316 65 316 61 315Z"),
        new("forearm-flexors", "M77 313C74 327 70 341 64 356C57 374 49 391 43 407L46 405C54 390 64 371 71 349C77 334 81 319 84 306C82 309 80 311 77 313Z"),
        new("lats", "M110 246C112 264 116 283 121 302C122 292 121 279 118 266C116 258 113 251 110 246Z"),
        new("obliques", "M112 239C121 247 134 252 147 252C146 257 146 261 146 265C134 264 122 257 114 248Z"),
        new("obliques", "M117 254C125 262 135 267 146 268C145 273 145 278 145 282C135 280 126 274 120 266Z"),
        new("obliques", "M122 271C128 278 136 283 145 285C145 291 145 296 146 300C137 298 129 292 124 285Z"),
        new("obliques", "M124 290C130 297 138 302 146 303C146 318 147 332 149 344C151 360 157 377 167 396C150 388 132 373 118 354C124 340 126 328 125 312Z"),
        new("abs", "M177 247C170 252 160 254 151 254C149 261 149 267 150 273C159 275 168 275 177 274Z"),
        new("abs", "M177 277C168 278 159 278 150 276C148 286 148 294 149 302C159 305 168 305 177 304Z"),
        new("abs", "M177 307C168 308 159 308 149 305C149 316 150 326 152 334C160 337 169 337 177 336Z"),
        new("abs", "M177 339C168 340 160 340 152 337C154 362 163 390 177 413Z"),
        new("glute-med", "M116 358C108 375 103 394 101 414C110 407 120 395 127 378C125 371 120 364 116 358Z"),
        new("quads", "M108 412C99 428 97 456 100 488C103 522 109 550 118 572C125 575 130 569 128 558C123 528 119 494 120 462C120 442 123 420 127 400C122 396 114 402 108 412Z"),
        new("quads", "M131 392C126 414 123 440 123 464C123 496 127 530 132 560C136 567 142 566 144 559C149 530 151 496 149 464C147 438 142 412 131 392Z"),
        new("quads", "M153 478C154 504 151 530 147 552C145 566 148 578 155 578C163 576 167 563 167 549C166 524 161 498 153 478Z"),
        new("adductors", "M137 384C151 394 166 407 176 424C177 454 175 488 170 520C168 508 167 494 164 478C160 444 151 412 137 384Z"),
        new("calves", "M118 606C108 626 102 648 106 670C109 690 117 709 124 727C124 702 120 674 118 648C117 632 117 616 118 606Z"),
        new("calves", "M152 606C160 624 164 644 161 666C159 688 152 709 146 727C145 702 147 670 149 644C150 630 151 616 152 606Z")
    ];

    public static readonly IReadOnlyList<MuscleShape> Back =
    [
        new("traps-upper", "M178 109C171 109 165 107 160 104C160 118 158 128 153 134C143 146 121 152 106 157C120 163 136 166 152 168C163 170 171 172 178 176Z"),
        new("traps-mid", "M178 180C164 175 146 172 124 170C140 176 153 184 160 196C167 212 173 238 178 266Z"),
        new("rhomboids", "M127 175C142 180 152 188 157 199C163 213 168 232 173 252C163 247 154 240 148 231C146 211 139 192 127 175Z"),
        new("rotator-cuff", "M113 170C118 171 121 173 124 177C136 193 143 211 145 230C136 232 124 228 114 220C108 214 107 207 109 200C111 190 113 180 113 170Z"),
        new("delt-side", SideDelt),
        new("delt-rear", "M103 158C109 162 111 170 109 179C107 195 101 211 91 223C86 230 80 236 73 240C81 227 87 212 89 198C91 182 96 168 103 158Z"),
        new("lats", "M110 222C122 233 136 237 148 235C156 247 165 253 173 257C173 266 172 274 170 282C166 296 163 308 160 320C157 331 151 339 144 344C134 336 127 325 123 308C116 288 110 262 109 238C108 232 109 226 110 222Z"),
        new("lower-back", "M178 271C175 284 171 297 168 309C164 322 161 338 160 354C163 366 171 377 178 386Z"),
        new("obliques", "M123 317C128 331 135 341 144 348C149 344 154 338 157 333C156 342 156 350 156 358C143 353 128 351 118 351C122 340 125 328 123 317Z"),
        new("triceps", "M88 229C83 236 77 242 70 245C62 258 54 274 50 289C51 296 57 297 61 293C71 281 80 263 85 247C88 239 89 234 88 229Z"),
        new("triceps", "M92 227C93 240 89 254 83 268C78 280 72 289 67 296C72 303 80 305 85 299C93 284 101 264 106 241C108 233 108 225 106 217C102 221 97 225 92 227Z"),
        new("forearm-extensors", "M48 306C39 322 33 340 31 358C29 374 29 388 28 402L32 406C35 388 39 370 45 352C50 338 53 326 55 313C52 311 50 309 48 306Z"),
        new("forearm-extensors", "M58 315C56 329 53 341 48 355C42 372 38 389 35 406C38 408 40 406 42 402C47 386 55 369 62 350C68 334 73 323 73 312C68 316 63 316 58 315Z"),
        new("forearm-flexors", "M77 309C76 323 72 338 66 354C60 370 52 386 45 402C45 407 48 405 50 401C57 387 66 370 72 350C78 334 82 319 85 306C82 306 79 307 77 309Z"),
        new("glute-med", "M116 355C130 354 144 357 156 362C160 369 166 377 172 384C158 380 142 381 129 388C117 395 108 405 102 416C103 395 108 374 116 355Z"),
        new("glute-max", "M177 391C163 384 146 384 132 391C115 400 104 416 102 436C101 448 106 457 115 461C126 467 140 468 152 465C164 462 173 455 177 446Z"),
        new("hamstrings", "M104 458C112 466 124 471 137 472C139 498 137 526 131 552C127 568 123 580 118 588C116 574 111 554 106 532C101 504 99 480 104 458Z"),
        new("hamstrings", "M141 472C151 471 159 469 167 464C169 498 167 530 162 560C160 572 159 581 158 589C151 583 146 572 142 560C140 532 141 502 141 472Z"),
        new("adductors", "M175 458C177 486 174 512 169 536C170 512 171 488 170 462Z"),
        new("calves", "M135 600C125 595 117 599 114 609C105 627 103 647 107 665C112 678 122 685 131 683C135 669 136 641 135 600Z"),
        new("calves", "M139 600C148 595 156 599 158 609C164 628 164 650 160 668C155 686 146 693 139 689C137 666 138 632 139 600Z"),
        new("calves", "M110 677C116 686 125 690 134 688C139 694 147 695 156 686C154 705 149 722 146 737C141 745 133 745 129 737C123 717 115 697 110 677Z")
    ];

    public static IReadOnlyList<MuscleShape> On(bool front) => front ? Front : Back;

    /// <summary>A point on a muscle's largest shape on one view: at its mean height, the middle of the shape's width there.</summary>
    public static (double X, double Y) Spot(string muscle, bool front) => Spots[(muscle, front)];

    // Last in the class: it reads the shapes above.
    static readonly Dictionary<(string, bool), (double X, double Y)> Spots = new[] { true, false }
        .SelectMany(front => On(front).GroupBy(shape => shape.Muscle).Select(muscle => ((muscle.Key, front), Middle(muscle.Select(shape => Points(shape.Path)).MaxBy(Size)!))))
        .ToDictionary(spot => spot.Item1, spot => spot.Item2);

    static double Size(List<(double X, double Y)> points) => (points.Max(p => p.X) - points.Min(p => p.X)) * (points.Max(p => p.Y) - points.Min(p => p.Y));

    static (double X, double Y) Middle(List<(double X, double Y)> points)
    {
        var y = points.Average(point => point.Y);
        var edges = Crossings(points, y);
        // A curved shape can cross the line twice; the wider part holds the point.
        var (left, right) = edges.Chunk(2).Select(pair => (pair[0], pair[1])).MaxBy(pair => pair.Item2 - pair.Item1);
        return ((left + right) / 2, y);
    }

    /// <summary>Where a closed outline crosses a horizontal line, from left to right. The shape lies between each pair.</summary>
    public static List<double> Crossings(List<(double X, double Y)> points, double y)
    {
        var crossings = new List<double>();
        for (var at = 0; at < points.Count; at++)
        {
            var (a, b) = (points[at], points[(at + 1) % points.Count]);
            if (a.Y <= y != b.Y <= y) crossings.Add(a.X + (y - a.Y) / (b.Y - a.Y) * (b.X - a.X));
        }
        crossings.Sort();
        return crossings;
    }

    /// <summary>A path of absolute M, L, C and Z commands as outline points on the drawing's grid.</summary>
    public static List<(double X, double Y)> Points(string path)
    {
        var points = new List<(double X, double Y)>();
        foreach (Match part in Regex.Matches(path, "([A-Za-z])([^A-Za-z]*)"))
        {
            var n = Regex.Matches(part.Groups[2].Value, @"-?\d+(\.\d+)?").Select(number => double.Parse(number.Value, CultureInfo.InvariantCulture)).ToArray();
            switch (part.Groups[1].Value)
            {
                case "M" or "L": points.Add((n[0], n[1])); break;
                case "C":
                    var (x, y) = points[^1];
                    for (var step = 1; step <= 12; step++)
                    {
                        double t = step / 12.0, u = 1 - t;
                        points.Add((u * u * u * x + 3 * u * u * t * n[0] + 3 * u * t * t * n[2] + t * t * t * n[4],
                            u * u * u * y + 3 * u * u * t * n[1] + 3 * u * t * t * n[3] + t * t * t * n[5]));
                    }
                    break;
                case "Z": break;
                default: throw new FormatException("The body drawing uses absolute M, L, C and Z only, got " + part.Value);
            }
        }
        return points;
    }
}
