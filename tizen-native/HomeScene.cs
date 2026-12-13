using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Krida;

sealed partial class App
{
    void DrawProfiles()
    {
        var pick = PickerItem;
        if (pick != null)
        {
            FeatureArt(pick,0,0,1920,1080,0,true);
            Logo(pick,1310,692,500,185,53,true);
            Text((string)pick["name"],990,902,820,36,1,true,"right");
            Text(string.Join("   ·   ",ArrayOf(Info(pick,"genres")).Take(3)),990,956,820,28,.82f,false,"right");
        }
        Text("▶ krida",165,65,495,62,1,true);
        Text("Choose a profile",172,159,680,32,.9f);
        int start = Math.Max(0, Math.Min(profile-2,profiles.Count-5));
        for (int i = start, y = 242; i < Math.Min(start+5,profiles.Count); i++)
        {
            bool on = i == profile;
            int size = on ? 170 : 124, x = 245-size/2;
            if (on) Box(x-4,y-4,size+8,size+8,1,true,20,"selection");
            Image("res:avatar"+i%4,x,y,size,size,16,on ? 1 : .79f,key:"profile"+i);
            if (profiles[i]["sharedViewer"] == null)
            {
                Box(x+5,y+size-40,35,35,.78f,false,11);
                Icon("LockSimple",x+10,y+size-35,25);
            }
            Text((string)profiles[i]["name"],365,y+size/2-(on ? 34 : 23),655,on ? 46 : 31,on ? 1 : .63f,on);
            y += size + 28;
        }
        if (profiles.Count == 0 && !busy) Text("Press OK to reload profiles",170,360,960,34);
    }

    void DrawLogin()
    {
        string name = (string)profiles[profile]["name"];
        Text(pin ? "Enter your PIN" : "Sign in",180,80,1560,52,1,true,"center");
        Text(name,190,166,1540,32,.78f,false,"center");
        if (!pin)
        {
            Text(new string('•',Math.Min(entry.Length,36)),344,238,1232,40,1,true,"center");
            DrawKeys(360,350,200,88);
            return;
        }
        for (int i = 0; i < 4; i++)
        {
            int x = 764+i*102;
            Box(x,262,86,106,i == entry.Length ? .35f : .17f,true,17);
            if (i < entry.Length) Box(x+32,304,22,22,1,true,11);
        }
        var keys = Keys;
        for (int i = 0; i < keys.Length; i++)
        {
            int y = 428+i/3*80;
            if (i == 12) Pill("Cancel",760,y+18,400,72,keyIndex == i);
            else KeyCap(keys[i],635+i%3*218,y,212,74,keyIndex == i);
        }
    }
    void KeyCap(string key,int x,int y,int w,int h,bool active)
    {
        Box(x,y,w,h,active ? 1 : .105f,true,8);
        if (key == "Search") { Icon("MagnifyingGlass",x+(w-33)/2,y+(h-33)/2,33,active); return; }
        int size = key.Length == 1 ? 36 : w < 100 ? 21 : 26;
        Text(key,x,y+(h-size*3/2)/2,w,size,1,active,"center",active);
    }
    void DrawKeys(int x,int y,int width,int height)
    {
        var keys = Keys;
        for (int i = 0; i < keys.Length; i++)
            KeyCap(keys[i],x+i%6*width,y+i/6*height,width-5,height-5,keyIndex == i && suggestion < 0 && Page == Screen.Keyboard);
    }

    void Header()
    {
        int[] x = { 645, 854, 1070 };
        if (top && nav == 3) Box(92,32,66,66,1,true,13);
        Image("res:avatar"+profile%4,96,36,58,58,10);
        Icon("CaretDown",170,54,23);
        if (top && nav == 3) Text("Switch profile",210,42,390,30,1,true);
        for (int i = 0; i < 3; i++)
            Pill(names[i],x[i],32,198,66,top && nav == i,29,tab == i ? .12f : 0,i == 1 ? "MagnifyingGlass" : null);
        Text("▶ krida",1520,35,303,39,1,true,"right");
    }

    void DrawSearch()
    {
        Header();
        bool grid = Page == Screen.Browse && !top;
        Text(entry.Length == 0 ? "Search" : entry.Substring(Math.Max(0,entry.Length-26)),96,131,496,38,1,true);
        DrawKeys(96,217,81,66);
        var terms = Terms;
        for (int i = 0; i < terms.Length; i++)
            Pill(terms[i],96,699+61*i,482,57,!grid && !top && suggestion == i,27,0);
        Text(search != null ? "Searching…" : searchError ?? Current?.Name ?? "Recommended for you",645,131,1180,38,1,true);
        if (Current == null || searchError != null) return;
        int start = Math.Max(0,Current.Column/4-1)*4;
        for (int i = start; i < Math.Min(start+8,Current.Items.Length); i++)
        {
            var item = Current.Items[i];
            Poster(item,646+298*(i%4),217+(i-start)/4*408,278,391,"result"+Api.Id(item),grid && i == Current.Column);
        }
    }

    void Peek(int row, int y)
    {
        if (row >= Shelves.Count) return;
        var shelf = Shelves[row];
        Text(shelf.Name,96,y,1650,34,.8f,true);
        int start = Math.Min(shelf.Column, Math.Max(0,shelf.Items.Length-6));
        for (int i = start; i < Math.Min(start+6,shelf.Items.Length); i++)
            Poster(shelf.Items[i],96+(i-start)*291,y+66,274,411,"peek"+row+"-"+i);
    }

    void DrawBrowse()
    {
        Header();
        if (Current == null)
        {
            Text(tab == 2 ? "Your Library is empty" : "Finding your next watch…",100,420,1720,54,1,true,"center");
            if (tab == 2) Text("Choose Plan to watch on a title to save it here.",100,525,1720,33,.78f,false,"center");
            return;
        }
        var item = Selected;
        string id = Api.Id(item);
        bool watching = Current.Name == "Continue watching";
        resumes.TryGetValue(id,out var p);
        if (featured)
        {
            FeatureArt(item,96,129,1728,702,25);
            Logo(item,150,454,557,196,68);
            Text(Facts(item),159,681,1540,29,.94f,true);
            Text(Join((string)item["name"],Episode(item),watching ? "Resume" : null),159,736,1510,36,1,true);
            if (watching) Progress(item,119,817,1682);
            Peek(Row,859);
            return;
        }
        Text(Current.Name,96,126,1630,37,1,true);
        int col = Current.Column;
        if (col > 0) Text($"{col+1} / {Current.Items.Length}",1614,130,206,27,.66f,false,"right");
        const int x = 96, y = 198, w = 864, h = 486;
        if (!top) Box(x-4,y-4,w+8,h+8,1,true,19,"selection");
        Box(x,y,w,h,1,false,15);
        FeatureArt(item,x,y,w,h,15);
        Logo(item,x+28,y+327,344,118,42);
        if (watching) Progress(item,x+5,y+h-12,w-10);
        for (int i = 1; i <= 3 && col+i < Current.Items.Length; i++)
        {
            var next = Current.Items[col+i];
            Poster(next,978+(i-1)*317,y,299,h,"strip"+Row+"-"+Api.Id(next),progress:watching);
        }
        string name = (string)item["name"];
        string left = null;
        if (watching && p != null)
        {
            int mins = (int)Math.Ceiling(((double)p["duration"]-(double)p["position"])/60);
            left = (bool?)p["finished"] == true ? "Next episode" :
                (mins >= 60 ? (mins/60)+"h " : "") + Math.Max(0,mins%60)+"m left";
        }
        Text(Join(name,Episode(item),left),96,703,1710,35,1,true);
        Text(Facts(item),97,761,1700,28,.88f,true);
        Text((string)(Info(item,"description") ?? item["overview"] ?? item["note"]),96,815,1410,30,.86f,lines:2);
        Peek(Row+1,915);
    }
}
