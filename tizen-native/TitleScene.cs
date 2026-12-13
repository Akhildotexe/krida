using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Krida;

sealed partial class App
{
    void DrawTitle()
    {
        if (Page == Screen.Episodes) { DrawEpisodes(); return; }
        if (Page == Screen.Sources) { DrawSources(); return; }
        FeatureArt(title,0,0,1920,1080,0,true);
        Logo(title,96,82,585,202,62);
        Text(Join((string)media["name"],Episode(media),(string)media["episodeTitle"]),96,303,1070,39,1,true);
        Text(Facts(title),96,375,1160,28,.94f,true);
        Text((string)(Info(title,"description") ?? title["overview"]),96,444,858,32,.94f,lines:3);
        var cast = string.Join(", ",ArrayOf(Info(title,"cast")).Take(3).Select(v => (string)v));
        if (cast.Length > 0) Text("Cast   " + cast,96,584,950,27,.77f);
        var actions = Actions;
        var icons = new[] { "Play", "FilmStrip", saved.Contains(Api.Id(media)) ? "Check" : "Plus", "Stack" };
        for (int i = 0; i < (episodes.Length == 0 ? 3 : 4); i++)
        {
            string label = i != 0 ? actions[i] : resume > 0 ? "Resume at " + Stamp(resume) : Join("Play",Episode(media));
            Pill(label,96,669+i*86,566,74,action == i,32,0,icons[i]);
        }
    }

    void DrawSources()
    {
        Image(ArtUrl(title,"background"),0,0,1920,1080,0,.22f,"backdrop");
        Image("res:left",0,0,1500,1080);
        Logo(title,94,125,475,185,52);
        Text((string)title["name"],96,344,493,35,1,true,lines:2);
        Text(Join(Episode(media),resume > 0 ? Stamp(resume) : null),96,454,500,29,.82f);
        Text("Change source",628,88,1040,47,1,true);
        Text($"{sourceIndex+1} / {sources.Length}",1510,107,300,27,.7f,false,"right");
        int first = Math.Max(0, Math.Min(sourceIndex-2,sources.Length-6));
        for (int i = first; i < Math.Min(first+6,sources.Length); i++)
        {
            int y = 194 + (i-first)*137;
            var s = sources[i];
            bool on = i == sourceIndex;
            var main = Join((string)s["resolution"], (string)s["quality"], (string)s["codec"], Tags(s,"hdr"));
            var note = Join(Tags(s,"audio"), Tags(s,"channels"), Tags(s,"languages"),
                s["size"] != null ? $"{(double)s["size"] / 1e9:0.0} GB" : null, (string)s["group"]);
            Box(612,y,1206,123,on ? 1 : .78f,on,18);
            Text(main.Length == 0 ? "Source "+(i+1) : main,642,y+12,1146,33,1,true,ink:on);
            Text(note,642,y+68,1146,26,.78f,ink:on);
        }
    }

    void DrawEpisodes()
    {
        Logo(title,96,94,488,155,54);
        Text((string)title["name"],96,273,516,39,1,true);
        var list = Seasons;
        int season = (int)episodes[episodeIndex]["season"];
        int index = Array.IndexOf(list,season);
        Text(Join((string)title["year"],list.Length+" season"+(list.Length == 1 ? "" : "s")),96,343,510,29,.76f);
        int start = Math.Max(0,Math.Min(index-3,list.Length-7));
        for (int i = start; i < Math.Min(start+7,list.Length); i++)
        {
            int y = 438 + (i-start)*82;
            bool on = i == index && seasons;
            if (i == index) Box(90,y,508,68,on ? 1 : .2f,true,34,"selection");
            Text("Season "+list[i],116,y+11,238,30,1,true,ink:on);
            int count = episodes.Count(e => (int)e["season"] == list[i]);
            Text(count + (count == 1 ? " episode" : " episodes"),359,y+14,210,26,.82f,false,"right",on);
        }
        Text("Season "+season,672,75,1054,39,1,true);
        int first = Array.FindIndex(episodes,e => (int)e["season"] == season);
        int after = first+episodes.Count(e => (int)e["season"] == season);
        start = Math.Max(first,Math.Min(episodeIndex,after-3));
        for (int i = start; i < Math.Min(start+3,after); i++)
        {
            var ep = episodes[i];
            bool on = !seasons && i == episodeIndex;
            int y = 167+(i-start)*287;
            if (on) Box(668,y-4,456,260,1,true,17,"episode-focus");
            Box(672,y,448,252,1,false,13);
            Image((string)ep["thumbnail"] ?? ArtUrl(title,"background"),672,y,448,252,13,key:"episode"+i);
            Image("res:bottom",672,y+99,448,153,13);
            Text(Episode(ep),693,y+183,405,30,1,true);
            var p = history.FirstOrDefault(a => (string)a["videoId"] == (string)ep["id"]);
            if ((double?)p?["duration"] > 0)
                Box(680,y+237,(int)(432*Math.Min(1,(double)p["position"]/(double)p["duration"])),6,1,true,3);
            Text((string)(ep["title"] ?? ep["name"]) ?? "Episode "+ep["episode"],1157,y+14,660,33,1,true,lines:2);
            Text((string)(ep["overview"] ?? ep["description"]),1157,y+104,661,27,.81f,lines:3);
            Text(Join((string)ep["runtime"],(bool?)p?["finished"] == true ? "Watched" : null),1157,y+209,650,24,.7f);
        }
    }
}
