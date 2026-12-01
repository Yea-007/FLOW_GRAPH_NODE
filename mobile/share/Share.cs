using System;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Linq;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Web.Script.Serialization;

internal class Share {
    const int Port = 47835;
    static string Base;
    sealed class Asset { public string Mime; public byte[] Data; public Asset(string mime,byte[] data){Mime=mime;Data=data;} }
    static readonly Dictionary<string,Asset> Files = new Dictionary<string,Asset>();
    static bool Local(IPAddress a) {
        byte[] b=a.GetAddressBytes(); return b.Length==4 && (b[0]==10 || b[0]==192&&b[1]==168 || b[0]==172&&b[1]>=16&&b[1]<=31);
    }
    static string FindAddress(string requested) {
        var addresses = NetworkInterface.GetAllNetworkInterfaces().Where(n=>n.OperationalStatus==OperationalStatus.Up)
            .SelectMany(n=>n.GetIPProperties().UnicastAddresses.Where(u=>Local(u.Address)).Select(u=>new {
                Name=n.Name, Ip=u.Address.ToString(), Gateway=n.GetIPProperties().GatewayAddresses.Any(g=>Local(g.Address)), Wifi=n.NetworkInterfaceType==NetworkInterfaceType.Wireless80211
            })).OrderByDescending(n=>n.Gateway).ThenByDescending(n=>n.Wifi).ToList();
        if(addresses.Count==0) throw new Exception("未找到局域网 IPv4 地址。请先连接 Wi-Fi、网线或手机热点。");
        if(requested!=null) {
            if(!addresses.Any(n=>n.Ip==requested)) throw new Exception("所选地址不属于当前局域网网卡。");
            return requested;
        }
        for(int i=0;i<addresses.Count;i++)Console.WriteLine((i+1)+". "+addresses[i].Name+"  "+addresses[i].Ip);
        if(addresses.Count>1 && !Console.IsInputRedirected){
            Console.Write("选择与手机同网的连接，按回车使用第一项：");string s=Console.ReadLine();int i;
            if(!String.IsNullOrWhiteSpace(s) && Int32.TryParse(s,out i) && i>=1 && i<=addresses.Count)return addresses[i-1].Ip;
        }
        return addresses[0].Ip;
    }
    static void AssetFile(string url,string name,string mime) {Files.Add(url,new Asset(mime,File.ReadAllBytes(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,name))));}
    static void Reply(NetworkStream stream,int status, Asset asset, bool head) {
        string header="HTTP/1.1 "+status+(status==200?" OK":" Not Found")+"\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Type: "+asset.Mime+"\r\nContent-Length: "+asset.Data.Length+"\r\n\r\n";
        byte[] bytes=Encoding.ASCII.GetBytes(header);stream.Write(bytes,0,bytes.Length);if(!head)stream.Write(asset.Data,0,asset.Data.Length);
    }
    static readonly Semaphore Slots=new Semaphore(8,8);
    static void Serve(TcpClient c) {
        try { using(c) {c.ReceiveTimeout=3000;c.SendTimeout=15000;using(var s=c.GetStream()){
            var buffer=new List<byte>();while(buffer.Count<4096) {int b=s.ReadByte();if(b<0)return;if(b==10)break;buffer.Add((byte)b);}
            var parts=Encoding.ASCII.GetString(buffer.ToArray()).Trim().Split(' ');if(parts.Length!=3)return;
            // Consume the rest of the headers before closing the socket after the response.
            int total=0,line=0;
            while(total++<16384){int b=s.ReadByte();if(b<0)return;if(b==10){if(line==0)break;line=0;}else if(b!=13)line++;}
            Asset asset;
            if((parts[0]=="GET"||parts[0]=="HEAD")&&Files.TryGetValue(parts[1],out asset))Reply(s,200,asset,parts[0]=="HEAD");
            else Reply(s,404,new Asset("text/plain",new byte[0]),false);
            c.Client.Shutdown(SocketShutdown.Send);
            c.ReceiveTimeout=1200;
            s.ReadByte();
        }}}catch(IOException){}catch(SocketException){}finally{Slots.Release();}
    }
    static int Main(string[] args) {
        try {
            Console.OutputEncoding=Encoding.UTF8;
            string address=FindAddress(args.Length>0?args[0]:null);Base="http://"+address+":"+Port;
            AssetFile("/floral.apk","floral.apk","application/vnd.android.package-archive");
            AssetFile("/version.json","version.json","application/json; charset=utf-8");
            AssetFile("/qr.js","qr.js","application/javascript");
            var manifest=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(Files["/version.json"].Data));
            using(var sha=SHA256.Create()){
                string hex=BitConverter.ToString(sha.ComputeHash(Files["/floral.apk"].Data)).Replace("-","").ToLowerInvariant();
                if(hex!=(string)manifest["sha256"] || Files["/floral.apk"].Data.Length!=Convert.ToInt64(manifest["size"]))throw new Exception("安装包与版本清单不匹配，请重新解压分发包。");
            }
            string page=File.ReadAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"install.html"))
                .Replace("{{BASE}}",Base).Replace("{{SOURCE}}",Uri.EscapeDataString(Base))
                .Replace("{{VERSION}}",WebUtility.HtmlEncode((string)manifest["versionName"]));
            Files.Add("/",new Asset("text/html; charset=utf-8",Encoding.UTF8.GetBytes(page)));
            var listener=new TcpListener(IPAddress.Parse(address),Port);listener.Start(16);
            try {
                Console.WriteLine("花笺 Android "+manifest["versionName"]+"  "+Base+"/\n保持此窗口打开；关闭窗口即停止分享。");
                if(!args.Contains("--no-browser"))Process.Start(new ProcessStartInfo(Base+"/"){UseShellExecute=true});
                bool timed=args.Contains("--one-hour");DateTime end=DateTime.UtcNow.AddHours(1);
                while(!timed||DateTime.UtcNow<end){
                    if(!listener.Pending()){Thread.Sleep(80);continue;}
                    TcpClient client=listener.AcceptTcpClient();
                    if(!Slots.WaitOne(0)){client.Close();continue;}
                    ThreadPool.QueueUserWorkItem(_=>Serve(client));
                }
            }finally{listener.Stop();}
            return 0;
        }catch(Exception e) {Console.Error.WriteLine(e.Message);if(args.Length==0){Console.WriteLine("按回车退出");Console.ReadLine();}return 1;}
    }
}

