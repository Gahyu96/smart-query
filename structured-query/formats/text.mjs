import { matches } from "../core/matches.mjs"
// Reference adapter: line numbers and inclusive line ranges are text addresses.
export default {
  id: "text",
  shell: String.raw`
agy_text_detect() {
  case "$2" in
    text|source|markdown|csv|tsv|log|xml|html)
      if [ "$5" = 1 ] && [ "$6" -gt "$8" ]; then
        printf 'minified-text\tcol\t\n'
      else
        printf '%s\tline\t\n' "$2"
      fi;;
    *) return 1;;
  esac
}
agy_text_outline() {
  if [ "$#" = 1 ]; then awk '{printf "%d\t%d\n", NR, length($0)}' < "$1"; return; fi
  awk -v first="$2" -v last="$3" -v limit="$4" '
    function flush() { if (start) printf "%d:%d\t%d\t%s\n",start,end,size,title; start=size=0 }
    NR>last {exit}
    {
      h=""
      if ($0 ~ /^#{1,6}[ \t]/ || $0 ~ /^[ \t]*(class|def|function|async def|export function)[ \t]/) {
        h=$0; sub(/^[ \t]+/,"",h); gsub(/\t/," ",h)
        if (h ~ /^(class|# )/) parent=h
        else if (parent!="") h=parent " > " h
        heading=h
      }
      if(NR<first) next
      if(start && (h!="" || size+length($0)+1>limit)) flush()
      if(!start) {start=NR; title=substr(heading,1,160); while(title ~ /[\300-\377][\200-\277]*$/) sub(/[\300-\377][\200-\277]*$/,"",title)}
      size+=length($0)+1; end=NR
    }
    END {flush()}' < "$1"
}
agy_text_search() {
  ${matches(String.raw`printf "%d\t%d\t%s\n",n,length(s),s`)}
}
agy_text_read() {
  local first="$2" last="$2"
  if [[ "$2" =~ ^L([1-9][0-9]*):C([1-9][0-9]*)-C([1-9][0-9]*)$ ]]; then
    awk -v line="\${BASH_REMATCH[1]}" -v lo="\${BASH_REMATCH[2]}" -v hi="\${BASH_REMATCH[3]}" '
      NR==line {
        for(i=1;i<=length($0);i++) {
          c=substr($0,i,1); if (c !~ /[\200-\277]/) n++
          if(n>=lo && n<=hi) printf "%s",c; if(n>hi) break
        }
        print ""; exit
      }' < "$1"; return
  fi
  case "$2" in *:*) first="\${2%%:*}"; last="\${2#*:}";; esac
  awk -v s="$first" -v e="$last" 'NR>e{exit} NR>=s{print}' < "$1"
}
# Preserve v2 line numbering and past-EOF response without slicing source lines.
agy_text_v2_read() {
  awk -v s="$2" -v e="$3" 'NR>e{exit} NR>=s{printf "%d:%s\n", NR, $0} END{if(NR<s) print "(file has " NR " lines)"}' < "$1"
}
`.trim().replaceAll('\\${', '${'),
}
