using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Krida;

sealed partial class App
{
    static readonly Dictionary<string,(string name, string icon)> actionNames = new Dictionary<string,(string,string)> {
        ["episodes"] = ("Episodes","Stack"), ["sources"] = ("Sources","FilmStrip")
    };

    void TitleBack(string key)
    {
        string id = Api.Id(title);
        Backdrop(title,0,0,1920,1080,0,key + id,true);
        // Keyed like the picture they shade, so all three stay put between this title's screens.
        Shade("left",0,0,1500,1080,key:key + "left");
        Shade("bottom",0,560,1920,520,.9f,key:key + "bottom");
    }

    void DrawTitle()
    {
        TitleBack("title:");
        // Laid out upward from the buttons, so the words always rest on them however much there is to say:
        // buttons, what Play will start, cast, description, scores, facts, and the logo on top.
        const int width = 860, buttons = 900;
        int y = buttons-44;
        // The Play button names the episode, so this line is only what the button can't hold.
        string line = (string)media["episodeTitle"] ?? "";
        resumes.TryGetValue(Api.Id(media),out var p);
        if (resume > 0 && (double?)p?["duration"] > 0 && (string)p["media"]?["videoId"] == (string)media["videoId"])
        {
            y -= 6;
            Bar(T.Edge,y,520,resume/(double)p["duration"]);
            y -= 14;
            line = Join(line,Left((double)p["duration"]-resume));
        }
        if (line.Length > 0)
        {
            y -= 42;
            Text(line,T.Edge,y,1300,T.Body,1,true);
            y -= 22;
        }
        var cast = string.Join(", ",ArrayOf(Info(title,"cast")).Take(3).Select(v => (string)v));
        if (cast.Length > 0)
        {
            y -= 36;
            Text("With " + cast,T.Edge,y,width,T.Small,T.Faint);
            y -= 12;
        }
        string about = (string)(Info(title,"description") ?? title["overview"]);
        if (!string.IsNullOrWhiteSpace(about))
        {
            // Room for as many lines as it needs, three at most.
            int lines = Bound((int)Math.Ceiling(Wide(about,T.Body,false)*1.1/width)-1,3)+1;
            y -= T.Body*lines*3/2;
            Text(about,T.Edge,y,width,T.Body,.88f,align:"para",lines:lines);
            y -= 22;
        }
        int? mine = Score(title);
        if (mine != null || Ratings(title) != null || Info(title,"imdbRating") != null)
        {
            y -= 40;
            int x = Scores(title,T.Edge,y);
            if (mine != null) Badge("You " + mine + "/10",x,y);
            y -= 18;
        }
        y -= 36;
        Text(Facts(title),T.Edge,y,1160,T.Meta,.96f,true);
        y -= 36;
        Logo(title,T.Edge,y-250,720,250,64,"titlelogo:" + Api.Id(title));
        var actions = TitleActions;
        int at = T.Edge;
        for (int i = 0; i < actions.Length; i++)
        {
            bool on = action == i && rateItem == null;
            string id = actions[i], label, icon;
            if (id == "play") { label = ((resume > 0 ? "Resume " : "Play ") + Episode(media)).TrimEnd(); icon = "Play"; }
            else if (id == "list") { bool kept = saved.Contains(Api.Id(media)); label = kept ? "In Plan to watch" : "Plan to watch"; icon = kept ? "Check" : "Plus"; }
            else if (id == "rate") { label = mine != null ? "Rated " + mine : "Rate"; icon = "Star"; }
            else (label,icon) = actionNames[id];
            // On a show the copies are one episode's, the one Play starts, so the button says which.
            if (id == "sources" && Episode(media) != null) label += " for " + Episode(media);
            at += Button(label,at,buttons,68,on,icon,"act:" + id,T.Body,shade:i == 0 ? T.Raised : T.Glass) + 14;
        }
        if (titleLoading) Dots(at+12,buttons+28);
    }

    void DrawOpening()
    {
        if (title != null)
        {
            TitleBack("title:");
            Box(0,0,1920,1080,.45f);
            Logo(title,660,330,600,210,60,"openlogo:" + Api.Id(title),true);
            Text(Join((string)media?["name"],Episode(media),(string)media?["episodeTitle"]),260,580,1400,T.Body,T.Dim,false,"center");
        }
        Text(opening,260,668,1400,T.Title,1,true,"center");
        Dots(924,740,14,now:true);
        Text("Back to cancel",260,980,1400,T.Small,T.Faint,false,"center");
    }

    static string Quality(JToken s)
    {
        string r = (string)s["resolution"] ?? "";
        return r.StartsWith("2160") || r.ToUpperInvariant() == "4K" ? "4K" : r.Length == 0 ? "SD" : r;
    }

    // The copies of this title, best first, as a panel over the title page or over the paused picture.
    void DrawSources()
    {
        bool live = player.Room != null;
        if (!live)
        {
            TitleBack("title:");
            Logo(title,T.Edge,96,640,220,60,"titlelogo:" + Api.Id(title));
        }
        Box(0,0,1920,1080,live ? .5f : .3f);
        Box(880,0,1040,1080,.95f,false,0,"panel");
        Text("Sources",940,64,600,T.Display,1,true);
        Text(Join((string)media["name"],Episode(media)),940,132,900,T.Meta,T.Dim);
        if (sources.Length == 0)
        {
            if (!sourcesLoading) { Text("No copies found",940,236,880,T.Body,T.Dim); return; }
            // The rows the copies will fill, with the dots where the first one lands.
            for (int i = 0; i < 5; i++) Box(940,214+i*140,884,124,.06f,true,18);
            Dots(988,270);
            return;
        }
        int first = Math.Max(0, Math.Min(sourceIndex-2,sources.Length-6));
        for (int i = first; i < Math.Min(first+6,sources.Length); i++)
        {
            int y = 214 + (i-first)*140;
            var s = sources[i];
            bool on = i == sourceIndex, current = (int?)s["index"] == playingIndex;
            var main = Join((string)s["quality"], (string)s["codec"], Tags(s,"hdr"));
            var note = Join(Tags(s,"audio"), Tags(s,"channels"), Tags(s,"languages"),
                s["size"] != null ? $"{(double)s["size"] / 1e9:0.0} GB" : null);
            Box(940,y,884,124,on ? 1 : .08f,true,18,"src" + (i-first));
            Text(Quality(s),954,y+35,150,36,1,true,"center",on);
            Box(1108,y+22,2,80,on ? .18f : .14f,!on);
            Text(main.Length == 0 ? "Copy " + (i+1) : main,1134,y+16,current ? 520 : 670,T.Body,1,true,ink:on);
            Text(note,1134,y+68,670,T.Small,on ? .8f : T.Dim,ink:on);
            if (current) Text("Playing",1654,y+18,150,T.Small,on ? .8f : T.Dim,true,"right",on);
        }
    }

    void DrawEpisodes()
    {
        Logo(title,T.Edge,94,488,155,54,"titlelogo:" + Api.Id(title));
        var list = Seasons;
        if (episodes.Length == 0)
        {
            Text(titleLoading ? "Getting episodes" : "No released episodes",T.Edge,320,700,T.Body,T.Dim);
            if (titleLoading) Dots(T.Edge+280,338);
            return;
        }
        int season = (int)episodes[episodeIndex]["season"];
        int index = Array.IndexOf(list,season);
        Text(Join(((string)title["year"])?.TrimEnd('-','–'),list.Length+" season"+(list.Length == 1 ? "" : "s")),T.Edge,286,510,T.Meta,T.Dim);
        int start = Math.Max(0,Math.Min(index-3,list.Length-8));
        for (int i = start; i < Math.Min(start+8,list.Length); i++)
        {
            int y = 370 + (i-start)*82;
            bool on = i == index && seasons;
            if (i == index) Box(90,y,508,68,on ? 1 : .16f,true,34,"season",true);
            Text("Season "+list[i],118,y+13,238,T.Body,i == index ? 1 : T.Dim,true,ink:on);
            int count = episodes.Count(e => (int)e["season"] == list[i]);
            Text(count + (count == 1 ? " episode" : " episodes"),359,y+16,210,T.Small,on ? .8f : T.Faint,false,"right",on);
        }
        Text("Season "+season,672,75,1054,T.Heading,1,true);
        int first = Array.FindIndex(episodes,e => (int)e["season"] == season);
        int after = first+episodes.Count(e => (int)e["season"] == season);
        start = Math.Max(first,Math.Min(episodeIndex,after-3));
        for (int i = start; i < Math.Min(start+4,after); i++)
        {
            var ep = episodes[i];
            bool on = !seasons && i == episodeIndex;
            int y = 167+(i-start)*287;
            string key = "episode" + ep["id"];
            if (on) Ring(672,y,448,252,13,"episode-focus");
            Box(672,y,448,252,.08f,true,13,key + ":slot");
            Image((string)ep["thumbnail"] ?? ArtUrl(title,"background"),672,y,448,252,13,key:key);
            // The episode below the last whole one shows only the top of its picture: it says there is more.
            if (y+252 > 1080) continue;
            Shade("bottom",672,y+99,448,153,1,13);
            Text(Episode(ep),693,y+190,405,T.Meta,1,true);
            var p = history?.FirstOrDefault(a => (string)a["videoId"] == (string)ep["id"]);
            if ((double?)p?["duration"] > 0) Bar(684,y+236,424,(double)p["position"]/(double)p["duration"]);
            Text((string)(ep["title"] ?? ep["name"]) ?? "Episode "+ep["episode"],1157,y+22,660,T.Title,1,true);
            Text((string)(ep["overview"] ?? ep["description"]),1157,y+86,661,T.Small,T.Dim,align:"para",lines:3);
            Text(Join((string)ep["runtime"],(bool?)p?["finished"] == true ? "Watched" : null),1157,y+206,650,T.Small,T.Faint);
        }
    }
}
