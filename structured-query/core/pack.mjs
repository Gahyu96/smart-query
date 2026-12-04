// Select intact client result blocks. Measure the actual visible UTF-8 bytes and UTF-16 units.
const shell = String.raw`
agy_add(){
local i=\${#blocks[@]}
owners[i]=$qid scores[i]=$1 labels[i]=$2 blocks[i]=$3
}
agy_meta(){ metas[qid]="\${metas[qid]}$1"$'\n'; }
agy_units(){
local continuation="\${1//[!$'\200'-$'\277']/}" astral="\${1//[!$'\360'-$'\364']/}"
units=$((\${#1}-\${#continuation}+\${#astral}))
}
chg(){
agy_units "$2"
b=$((b+$1*\${#2})); c=$((c+$1*units))
}
fit(){ ((b<=BYTE_LIMIT && c<=CHAR_LIMIT)); }
take(){
local i=$1 x=$b y=$c
[ -n "\${blocks[i]}" ] || return 1
if ((idx)); then chg -1 "\${labels[i]}"$'\n'; fi
chg 1 "\${blocks[i]}"$'\n'
if fit; then picked[i]=1; else b=$x c=$y; return 1; fi
}
agy_emit(){
local i j q n b=0 c=0 units x y idx=1 total=0 f h
local end='若已足以回答，不必读剩余块' warn='定位头超过批次预算；请分批查询。' missing='另有 999999999 块未列出；请缩小查询。'
local -a seed omitted picked
chg 1 "$warn"$'\n\n未读目录:\n'"$end"$'\n'"$missing"$'\n'
for q in "\${!heads[@]}"; do chg 1 "\${heads[q]}"$'\n'; done
# SEARCH_RESERVE
for q in "\${!heads[@]}"; do
chg 1 "\${metas[q]}"
if ! fit; then chg -1 "\${metas[q]}"; metas[q]=; omitted[0]=1; fi
done
if [ -n "\${omitted[0]}" ]; then printf '%s\n' "$warn"; fi
x=$b y=$c
for i in "\${!blocks[@]}"; do
chg 1 "\${labels[i]}"$'\n'
if ! fit; then idx=0; b=$x c=$y; break; fi
done
for i in "\${!blocks[@]}"; do
q=\${owners[i]} j=\${seed[q]-}
if [ -n "\${blocks[i]}" ] && { [ -z "$j" ] || ((\${#blocks[i]}<\${#blocks[j]})); }; then seed[q]=$i; fi
done
for i in "\${seed[@]}"; do take "$i" || :; done
while read -r n i; do take "$i" || :; done < <(
for i in "\${!blocks[@]}"; do
[ -n "\${picked[i]}" ] || printf '%s %s\n' "\${scores[i]}" "$i"
done | sort -k1,1nr -k2,2n)
for q in "\${!heads[@]}"; do
printf '%s\n%s' "\${heads[q]}" "\${metas[q]}"
f=0 h=0
for i in "\${!blocks[@]}"; do
[ "\${owners[i]}" = "$q" ] || continue
if [ -n "\${picked[i]}" ]; then printf '%s\n' "\${blocks[i]}"; else
omitted[++total]=$i
# SEARCH_COUNT
fi
done
# SEARCH_REPORT
done
((total)) || return 0
printf '\n未读目录:\n'
if ((idx)); then
for ((j=1;j<=total;j++)); do printf '%s\n' "\${labels[omitted[j]]}"; done
else printf '另有 %d 块未列出；请缩小查询。\n' "$total"; fi
printf '%s\n' "$end"
}
agy_capture(){
local o
 o=$("$1" 2>&1 | head -c $((BYTE_LIMIT+1)))
if ((\${#o}>BYTE_LIMIT)); then agy_add 0 "[$qid] 输出超过批次预算；请缩小查询。" ''; else agy_add 0 "[$qid] \${#o} B；请缩小查询。" "\${o:-(no output)}"; fi
}
`.trim().replaceAll('\\${', '${')

export default function renderPack({ search, capture }) {
  const notes = search ? [
    `for q in "\${!heads[@]}"; do for i in "\${!searchhits[@]}"; do [ "\${owners[i]}" != "$q" ] || { chg 1 '其余 999999999 文件 999999999 处片段因预算未显示'$'\\n'; break; }; done; done`,
    `[ -z "\${searchhits[i]}" ] || { ((f++)); ((h+=searchhits[i])); }`,
    `((f==0)) || printf '其余 %d 文件 %d 处片段因预算未显示\\n' "$f" "$h"`,
  ] : ["", "", ""]
  const code = shell.replace(/^# SEARCH_(?:RESERVE|COUNT|REPORT)$/gm, () => notes.shift())
  return capture ? code : code.slice(0, code.indexOf("\nagy_capture()"))
}
