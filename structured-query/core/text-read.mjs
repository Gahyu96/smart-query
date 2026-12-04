// Fast path for an explicit, known text suffix. Other formats keep the shared renderer.
export default String.raw`
R(){
local p=$1 f=$2 s=$3 e=$4 fp=$5 b n m u k r a z t x f0=binary o= d= i=0 all=0 sum=0
if [ ! -f "$p" ] || [ ! -r "$p" ]; then
f=missing; [ ! -d "$p" ] || f=directory; [ ! -f "$p" ] || f=unreadable
printf 'loc[1] format=%s bytes=- lines=- max=- utf8=na addr=none\nnot a regular file: %s\n' "$f" "$p"; return
fi
b=$(wc -c < "$p"); b=$((b+0))
read -r n m u k < <(awk '
BEGIN{c="[\200-\277]";v="^([\001-\177]|[\302-\337]" c "|\340[\240-\277]" c "|[\341-\354\356-\357]" c c "|\355[\200-\237]" c "|\360[\220-\277]" c c "|[\361-\363]" c c c "|\364[\200-\217]" c c ")*$"}
{l=length($0);if(l>m)m=l;if(!u&&$0!~v)u=1}
END{printf "%d %d %s %d\n",NR,m,u?"no":"yes",k}' < "$p") || { printf 'error: cannot inspect %s\n' "$p"; return; }
case "$(head -c 8 < "$p" | tr -d '\000')" in
%PDF-*) k=1; f0=pdf;; $'\177ELF'*) k=1; f0=elf;;
$'\037\213'*|$'PK\003\004'*|$'PK\005\006'*|BZh*|$'\3757zXZ'*|$'\050\265\057\375'*|PAR1*) k=1;;
esac
case "$(file -b --mime - < "$p" 2>/dev/null)" in
*charset=binary) if ((b)); then k=1; fi;;
esac
if (( k || $(LC_ALL=C tr -dc '\000' < "$p" | head -c1 | wc -c) )); then printf 'loc[1] format=%s bytes=%s lines=- max=- utf8=na addr=offset\n' "$f0" "$b"; return; fi
x=line; if ((n==1 && m>CHAR_LIMIT)); then f=minified-text x=col; fi
printf -v r 'loc[1] format=%s bytes=%s lines=%s max=%s utf8=%s addr=%s\n' "$f" "$b" "$n" "$m" "$u" "$x"
printf '%s' "$r"
local B=$((BYTE_LIMIT-\${#header}-\${#r}-2)) C=$((CHAR_LIMIT-\${#header}-\${#r}-2))
if [ -n "$fp" ]; then
z=$(S "$p")
if [ "$z" != "$fp" ]; then printf '文件已变更：期望 %s，实际 %s；请重新定位。\n' "$fp" "$z"; return; fi
fi
if ((n<s)); then printf '(file has %s lines)\n' "$n"; return; fi
x=$(L "$p" "$s" "$e")
if F "$x"; then printf '%s\n' "$x"; return; fi
[ -n "$z" ] || z=$(S "$p")
if ((e>n)); then e=$n; fi
if ((s==e)); then
printf '\n未读目录:\n[1] %s @ %s:%s | %s B | fp=%s | hits=0；该范围无法再拆小且没有命中地址，建议先 search 缩小。\n若已足以回答，不必读剩余块\n' "$p" "$s" "$e" "$m" "$z"
return
fi
local footer='若已足以回答，不必读剩余块' parent="[1] $p @ $s:$e"
local -a ranges sizes titles
while IFS=$'\t' read -r a b t; do
if ((all<13)); then ranges[all]=$a sizes[all]=$b titles[all]=$t; fi
((all+=1,sum+=b))
done < <(awk -v s="$s" -v e="$e" '
function out(){if(a)printf "%d:%d\t%d\t%s\n",a,j,b,t;a=b=0}
NR>e{exit}
{h="";if(/^(#{1,6}[ \t]|[ \t]*(class|def|function|async def|export function)[ \t])/){h=$0;sub(/^[ \t]+/,"",h);gsub(/\t/," ",h);if(h~/^(class|# )/)p=h;else if(p!="")h=p " > " h;z=h}
if(NR<s)next
l=length($0)+1;if(a&&(h!=""||b+l>2000))out()
if(!a){a=NR;t=substr(z,1,160);sub(/[\300-\377][\200-\277]*$/,"",t)}
b+=l;j=NR}
END{out()}' < "$p")
if ((all>12)); then d="$parent | $sum B | fp=$z | hits=0；该范围拆出 $all 块共 $(((sum+1023)/1024)) KB，通常无需全读，建议先 search 缩小或按标题挑选。"$'\n'; fi
local rest="$parent | $sum B | fp=$z | hits=0；其余范围请继续定位。"$'\n' reserve=$'\n未读目录:\n'"$footer"$'\n'
for ((i=0;i<all && i<12;i++)); do
 a=\${ranges[i]} b=\${sizes[i]} t=\${titles[i]}
 x=$(L "$p" "\${a%:*}" "\${a#*:}")
 if F "$o$x"$'\n'"$reserve$d$rest"; then o="$o$x"$'\n'; ((all<=12)) || break
 elif ((all<=12)); then d="$d[1] $p @ $a | $b B | fp=$z | \${t:-范围 $a} | hits=0；建议先 search 缩小。"$'\n'; fi
done
if ! F "$o$reserve$d"; then d=$rest; fi
printf '%s' "$o"
if [ -n "$d" ]; then printf '\n未读目录:\n%s%s\n' "$d" "$footer"; fi
}
S(){ stat -c '%Y:%s' -- "$1" 2>/dev/null || stat -f '%m:%z' -- "$1" 2>/dev/null || printf -- '-'; }
L(){ awk -v s="$2" -v e="$3" 'NR>e{exit} NR>=s{print NR ":" $0}' < "$1" | head -c $((BYTE_LIMIT+1)); }
F(){
local n=\${#1}
((n<=B)) && { ((n<=C)) || ((n-$(printf %s "$1"|awk '{n+=gsub(/[\200-\277]/,"")-gsub(/[\360-\364]/,"")}END{print n+0}')<=C)); }
}
`.trim().replaceAll('\\${', '${')
