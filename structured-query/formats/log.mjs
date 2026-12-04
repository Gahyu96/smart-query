import { matches } from "../core/matches.mjs"
export default {
  id: "log",
  shell: String.raw`
agy_log__ts_awk() {
  LC_ALL=C awk -v BINMODE=3 -v m="$1" '
    function v(b,l,p,mo,d,h,n,c){
      if(p<=length(l)&&substr(l,p,1)!~/[ \t\]"\047,:|;)]/)return 0
      if(mo+0<1||mo+0>12||d+0<1||d+0>31||h+0>23||n+0>59||c+0>60)return 0
      return b==""||b~/^[ \t]*(\[|<[0-9]+>(1[ \t]+)?|([A-Z]+[ \t:|-]+)?(\[[ 0-9A-Za-z_.:\/-]*\][ \t]*)?\[?|[0-9A-Za-z_.:\/-]+[ \t]*\|[ \t]*\[?)$/||b~/^([ \t]*|.*[ \t{,"])(time|ts|timestamp|date|datetime|@timestamp)["\047]?[ \t]*[:=][ \t]*["\047]?$/||b~/^[^ \t]+[ \t]+([^ \t]+[ \t]+)?([^ \t]+[ \t]+)?([^ \t]+[ \t]+)?\[$/
    }
    function ts(l, hd,bf,tm,ln){
      hd=substr(l,1,160)
      if(match(hd,/[0-9][0-9][0-9][0-9][-\/][0-9][0-9][-\/][0-9][0-9][T _][0-9][0-9]:[0-9][0-9]:[0-9][0-9]([.,][0-9]+)?(Z|[+-][0-9][0-9]:?[0-9][0-9])?/)){
        bf=substr(hd,1,RSTART-1);tm=substr(hd,RSTART,RLENGTH)
        if(v(bf,l,RSTART+RLENGTH,substr(tm,6,2),substr(tm,9,2),substr(tm,12,2),substr(tm,15,2),substr(tm,18,2)))return tm
      }
      if(match(hd,/[0-9][0-9]\/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\/[0-9][0-9][0-9][0-9]:[0-9][0-9]:[0-9][0-9]:[0-9][0-9]([ ]+[+-][0-9][0-9][0-9][0-9])?/)){
        bf=substr(hd,1,RSTART-1);tm=substr(hd,RSTART,RLENGTH)
        if(v(bf,l,RSTART+RLENGTH,1,substr(tm,1,2),substr(tm,13,2),substr(tm,16,2),substr(tm,19,2)))return tm
      }
      if(match(hd,/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[ ]+[0-9][0-9]?[ ]+[0-9][0-9]:[0-9][0-9]:[0-9][0-9]/)){
        bf=substr(hd,1,RSTART-1);tm=substr(hd,RSTART,RLENGTH);ln=length(tm)
        if(v(bf,l,RSTART+RLENGTH,1,substr(tm,4,ln-12),substr(tm,ln-7,2),substr(tm,ln-4,2),substr(tm,ln-1,2)))return tm
      }
      return ""
    }
    function fl(){
      if(!n)return
      a=(s==e?s:s":"e)
      if(t!="")printf"%s\t%d\t%s\n",a,b,t;else printf"%s\t%d\n",a,b
      n=0
    }
    m=="d"{
      if(NR>200||ne>=80)exit
      if($0~/^[ \t]*$/)next
      ne++;if(ts($0)!="")ok++
      if(ok>=2){hit=1;exit}
      next
    }
    m=="o"{
      if(!n){s=NR;b=length($0);t=ts($0)}else b+=1+length($0)
      e=NR;n++;if(n==50)fl()
    }
    END{if(m=="d")exit(hit||(ne==1&&ok==1)?0:1);fl()}
  ' < "$2"
}
agy_log__has_timestamps_sh() {
  local p="$1" l h s t=0 n=0 m=0 ws=$' \t\r'
  local mo='Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec'
  local r1='^([[:blank:]]*(\[|<[0-9]+>(1[[:blank:]]+)?|([A-Z]+[[:blank:]:|-]+)?(\[[ 0-9A-Za-z_.:/-]*\][[:blank:]]*)?\[?|[0-9A-Za-z_.:/-]+[[:blank:]]*\|[[:blank:]]*\[?|([[:blank:]]*|.*[[:blank:]{,"])(time|ts|timestamp|date|datetime|@timestamp)["'\'']?[[:blank:]]*[:=][[:blank:]]*["'\'']?))?[0-9]{4}[-/][0-9]{2}[-/][0-9]{2}[T _][0-9]{2}:[0-9]{2}:[0-9]{2}'
  local r2='^([[:blank:]]*(\[|<[0-9]+>(1[[:blank:]]+)?|([A-Z]+[[:blank:]:|-]+)?(\[[ 0-9A-Za-z_.:/-]*\][[:blank:]]*)?\[?|[0-9A-Za-z_.:/-]+[[:blank:]]*\|[[:blank:]]*\[?))?('"$mo"')[ ]+[0-9]{1,2}[ ]+[0-9]{2}:[0-9]{2}:[0-9]{2}'
  local r3='^([^[:blank:]]+[[:blank:]]+){0,4}\[?[0-9]{2}/('"$mo"')/[0-9]{4}:[0-9]{2}:[0-9]{2}:[0-9]{2}'
  while IFS= read -r l || [ -n "$l" ]; do
    t=$((t+1)); [ "$t" -le 200 ] && [ "$n" -lt 80 ] || break
    s="\${l//[$ws]/}"; [ -n "$s" ] || continue
    n=$((n+1)); h="\${l:0:160}"
    if [[ "$h" =~ $r1 ]] || [[ "$h" =~ $r2 ]] || [[ "$h" =~ $r3 ]]; then
      m=$((m+1)); [ "$m" -lt 2 ] || return 0
    fi
  done < "$p"
  [ "$n" -eq 1 ] && [ "$m" -eq 1 ]
}
agy_log_detect() {
  local p="$1" h="$2" b="$4" l="$5" ml="$6" c="$8"
  case "$h" in
    log|text)
      if [ "$l" = 1 ]; then
        case "$ml:$c" in
          ""|*:[!0-9]*|*[!0-9]:*|:*|*:) ;;
          *) [ "$ml" -le "$c" ] || return 1;;
        esac
      fi
      if [ "$h" = log ]; then printf 'log\tline\tawk,grep\n'; return 0; fi
      [ -f "$p" ] && [ -r "$p" ] && [ "$b" != 0 ] && [ "$l" != 0 ] || return 1
      if command -v awk >/dev/null 2>&1; then
        agy_log__ts_awk d "$p" || return 1
      else
        agy_log__has_timestamps_sh "$p" || return 1
      fi
      printf 'log\tline\tawk,grep\n';;
    *) return 1;;
  esac
}
agy_log_outline() {
  [ -z "$2" ] || return 0
  [ -f "$1" ] && [ -r "$1" ] || return 1
  agy_log__ts_awk o "$1"
}
agy_log_search() {
  ${matches(String.raw`printf "%d\t%d\t%s\n",n,length(s),s`)}
}
agy_log_read() {
  local p="$1" a="$2" s="$2" e="$2"
  [ -f "$p" ] && [ -r "$p" ] && [ -n "$a" ] || return 1
  case "$a" in *:*) s="\${a%%:*}"; e="\${a#*:}";; esac
  : "\${s:=1}"
  case "$s" in *[!0-9]*) return 1;; esac
  [ "$s" -ge 1 ] || return 1
  if [ -n "$e" ]; then
    case "$e" in *[!0-9]*) return 1;; esac
    [ "$e" -ge "$s" ] || return 1
  fi
  LC_ALL=C awk -v BINMODE=3 -v s="$s" -v e="\${e:-0}" 'e&&NR>e{exit} NR>=s' < "$p"
}
`.trim().replaceAll('\\${', '${'),
}
