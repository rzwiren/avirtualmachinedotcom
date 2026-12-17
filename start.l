// Rotate the story at a line boundary and wrap back to its beginning.
rot:{[t;r]
  n:#t
  b:&"\n"=t
  a:if[r & (0<#b); 1+(b@(rand #b)); 0]
  (t,"\n")@((a+!n)%(n+1))
}

g:js.global
av:js.get[g;"ouliHost"]
doc:js.get[g;"document"]
ar:js.get[g;"Array"]
ou:js.callm[(doc;"getElementById");"out"]
ot:js.callm[(doc;"getElementById");"outText"]
nd:js.callm[(doc;"createTextNode");""]
js.callm[(ot;"append");nd]
ca:js.callm[(doc;"getElementById");"caret"]
cs:js.get[ca;"style"]
sh:js.get[av;"story"]
txt:js.str[sh]
js.drop[sh]
src:js.callm[(doc;"getElementById");"langCode"]
sh:js.get[av;"source"]
js.set[(src;"textContent");sh]
js.drop[sh]
js.drop[src]
st:{i:0;timer:0}

// Read one Unicode character from the browser's Array.from result.
ch:{[a;i]
  h:js.get[a;repr i]
  c:js.str[h]
  js.drop[h]
  c
}

// Build parallel arrays. Find maps space and newline to 0 and 1, and everything else to 2.
pl:{[t]
  a:js.callm[(ar;"from");t]
  h:js.get[a;"length"]
  n:*lex js.str[h] // The bridge exposes the array length as text.
  js.drop[h]
  f:ch[a;mis]
  c:f'!n
  js.drop[a]
  {chars:c;delays:(10 800 50)@((," ";,"\n")?c);buf:t}
}

// Replace the arrays only on restart. Each tick advances the cursor and timer.
sq:pl[rot[txt;0]]

// Keep the newest text in view when the output overflows.
sc:{[]
  h:js.get[ou;"scrollHeight"]
  js.set[(ou;"scrollTop");h]
  js.drop[h]
}

// Cancel the pending tick and release its browser handle.
cl:{[t]
  if[0~t; 0; [js.callm[(g;"clearTimeout");t]; js.drop[t]]]
}

// Render one character and schedule the next tick using the precomputed delay.
tk:{[s]
  cl[s@`timer]
  i:s@`i
  t:if[i<#sq.delays;
    [
      js.callm[(nd;"appendData");sq.chars@i]
      sc[]
      js.callm[(g;"setTimeout");(cb;sq.delays@i)]
    ];
    [js.set[(cs;"display");"none"];0]]
  {i:i+1;timer:t}
}

// Start rendering the prepared arrays from the beginning.
rs:{[s]
  cl[s@`timer]
  js.set[(nd;"data");""]
  js.set[(cs;"display");""]
  tk[{i:0;timer:0}]
}

// Finish the current reading immediately when Space is pressed.
sk:{[s]
  cl[s@`timer]
  js.set[(nd;"data");sq.buf]
  js.set[(cs;"display");"none"]
  sc[]
  {i:s@`i;timer:0}
}

// Let Space activate links and disclosures or scroll the focused source.
ui:{[e]
  t:js.get[e;"target"]
  h:js.callm[(t;"closest");"a, summary, pre"]
  v:0<#js.str[h]
  js.drop[h]
  js.drop[t]
  v
}

// Use the active browser event to dispatch the demo's keys from Lang.
ky:{[]
  e:js.get[av;"event"]
  h:js.get[e;"key"]
  k:js.str[h]
  js.drop[h]
  t:if[(k~,"r") | (k~,"R");1;(k~," ") & (0=ui[e]);2;0]
  if[t;js.callm[(e;"preventDefault");()];0]
  js.drop[e]
  t
}

cb:js.callm[(av;"callback");"#(st:tk[st])"]
kb:js.callm[(av;"callback");"k:ky[]; if[1~k;[sq:pl[rot[txt;1]]; #(st:rs[st])];2~k;#(st:sk[st]);0]"]
js.callm[(doc;"addEventListener");("keydown";kb)]
#(st:rs[st])
