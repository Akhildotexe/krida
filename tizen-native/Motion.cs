using System;

namespace Krida;

// Shared by the native renderer and the recorded remote walk.
static class Motion
{
    // A picture or a row takes Travel to move. What shows where the remote is (an outline, a pill) takes Step, so
    // it keeps up with the remote. Opacity takes Dissolve, so what arrives is readable before it has stopped
    // moving. What leaves takes Leave: shorter and quieter than what arrives.
    public const int Travel = 320, Step = 200, Dissolve = 150, Leave = 120;

    // A compact preview and an expanded row have different columns. Never interpolate between
    // those layouts. Bring the new layout in as one piece, using the old Home ease-out.
    public sealed class RowSlide
    {
        int? previous;
        (int tab, int row, int column, int scroll)? previousPosition;
        long last = -1000;

        public (int offset, int span) Next(int? row, long now)
        {
            var from = previous;
            previous = row;
            if (!row.HasValue || !from.HasValue || row == from) return (0,0);
            return Step(row.Value-from.Value,now);
        }

        (int offset, int span) Step(int direction, long now, int limit = 32)
        {
            bool quick = now-last < 150;
            last = now;
            int distance = Math.Min(limit,quick ? 12 : 32);
            return (Math.Sign(direction)*distance,quick || limit <= 8 ? 120 : 190);
        }

        // Opening a title and returning shouldn't count as a move.
        public Slide Next(App app, long now)
        {
            var stage = app.Stage;
            if (stage != "home" && stage != "search" && stage != "library")
            {
                previousPosition = null;
                previous = null;
                return default;
            }
            var from = previousPosition;
            var at = app.BrowsePosition;
            previousPosition = at;
            var vertical = Next(stage == "home" ? at.row : (int?)null,now);
            if (!from.HasValue) return default;
            var old = from.Value;
            if (old.tab != at.tab)
                return new Slide(app.ContentStart,app.ContentEnd,Step(at.tab-old.tab,now),horizontal:true,tab:true);
            if (vertical.offset != 0) return new Slide(app.ContentStart,app.ContentEnd,vertical);
            if (stage == "home")
            {
                if (at.row < 0 || old.column == at.column) return default;
                return new Slide(app.CardsStart,app.CardsEnd,Step(at.column-old.column,now),horizontal:true);
            }
            // Keep the top edge below the heading, including on an upward reversal.
            int rows = old.row != at.row ? at.row-old.row : at.scroll-old.scroll;
            if (rows != 0) return new Slide(app.CardsStart,app.CardsEnd,Step(rows,now,12));
            if (old.column == at.column || app.FocusEnd == 0) return default;
            int columns = stage == "search" ? 4 : 5;
            return new Slide(app.FocusStart,app.FocusEnd,Step(at.column-old.column,now,8),
                horizontal:old.column/columns == at.column/columns);
        }
    }

    public readonly struct Slide
    {
        public readonly int Start, End, X, Y, Span;
        public readonly bool Tab;
        public Slide(int start, int end, (int offset,int span) step, bool horizontal = false, bool tab = false)
        {
            Start = start; End = end; Tab = tab;
            X = horizontal ? step.offset : 0;
            Y = horizontal ? 0 : step.offset;
            Span = step.span;
        }
    }

    // Every move follows a bezier from (0,0) to (1,1) with control points (Lead, speed × Lead) and (Tail, 1): it
    // sets off at "speed" and settles long, like a spring with no bounce. Speed is in distances per duration.
    // A move from rest has speed 0: it starts gently, so its first frame is a small step and not a jump.
    // A move that takes over from one still under way starts at the speed that one had (Carry), and the faster
    // it starts the later it slows (Tail). So presses that come quickly, and a held button, read as one movement
    // and not as a run of starts and stops: at ten presses a second a row's slowest frame is 0.88 of its fastest.
    public const float Lead = .22f, Slowest = -1, Fastest = 5;
    public static float Tail(float speed) => Math.Max(.06f,Math.Min(.8f,.3f*speed));

    // How far along a move is at a moment (0 to 1 of its duration), and how fast that is changing.
    public static (float progress, float rate) At(float speed, double moment)
    {
        if (moment <= 0) return (0,speed);
        if (moment >= 1) return (1,0);
        double tail = Tail(speed), first = speed*Lead, low = 0, high = 1;
        // The curve's time, 3s(1-s)²·Lead + 3s²(1-s)·tail + s³, only rises, so halving finds s.
        for (int i = 0; i < 24; i++)
        {
            double mid = (low+high)/2;
            if (3*mid*(1-mid)*(1-mid)*Lead + 3*mid*mid*(1-mid)*tail + mid*mid*mid < moment) low = mid; else high = mid;
        }
        double s = (low+high)/2;
        double progress = 3*s*(1-s)*(1-s)*first + 3*s*s*(1-s) + s*s*s;
        double rise = 3*first*(1-s)*(1-3*s) + 6*s*(1-s), run = 3*Lead*(1-s)*(1-3*s) + 3*tail*s*(2-3*s) + 3*s*s;
        return ((float)progress,(float)(rise/run));
    }

    // The speed for a move that takes over from one under way, when all that changes is one number (a size, or a
    // place it was already heading for): what was left of the old move, covered at the speed it had.
    public static float Carry(float speed, double moment)
    {
        var (progress,rate) = At(speed,moment);
        return progress > .999f ? 0 : Bound(rate/(1-progress));
    }

    // The same for a place: where the view is now, and the speed to set off at towards its new place. Only the
    // part of the old speed that points at the new place counts, so turning back starts by slowing down.
    public static float Carry(float speed, double moment, float fromX, float fromY, float toX, float toY,
        float nextX, float nextY, out float x, out float y)
    {
        var (progress,rate) = At(speed,moment);
        x = fromX + (toX-fromX)*progress;
        y = fromY + (toY-fromY)*progress;
        float dx = nextX-x, dy = nextY-y, far = dx*dx + dy*dy;
        return far < 1 ? 0 : Bound(((toX-fromX)*dx + (toY-fromY)*dy)*rate/far);
    }

    static float Bound(float speed) => Math.Max(Slowest,Math.Min(Fastest,speed));
}
