// Stream matches and context; never parse grep output or a platform-specific filename prefix.
export function matches(emit, helpers = "") {
  return String.raw`P="$2" LC_ALL=C awk -v rx="$3" -v ic="$4" -v c="$5" -v m="$6" '
 BEGIN{p=ENVIRON["P"];if(ic)p=tolower(p)}
 {s=ic?tolower($0):$0; hit=m!=0&&(rx?s~p:index(s,p)>0)
 if(hit){for(i=NR-c;i<NR;i++)if(i>last&&i>0)emit(i,buf[i%(c+1)],"-");end=NR+c;if(m>0)m--}
 if(hit||NR<=end)emit(NR,$0,hit?":":"-");buf[NR%(c+1)]=$0;if(!m&&NR>=end)exit}
 ${helpers}
 function emit(n,s,k, a,at,lo,hi,i){last=n;${emit}}
 ' < "$1"`
}
