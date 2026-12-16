(function(){
  const labels={overview:"Overview",mining:"Proof of work",staking:"Staking pool"};
  function show(name){
    document.querySelectorAll(".view").forEach(v=>v.classList.toggle("active",v.id==="view-"+name));
    document.querySelectorAll("[data-view]").forEach(b=>b.classList.toggle("active",b.dataset.view===name));
    document.getElementById("pageCrumb").textContent=labels[name]||"Overview";
    document.getElementById("sidebar").classList.remove("open");
    history.replaceState(null,"","#"+name);
    window.scrollTo({top:0,behavior:"smooth"});
  }
  document.addEventListener("click",e=>{
    const b=e.target.closest("[data-view]");
    if(b&&labels[b.dataset.view]){e.preventDefault();show(b.dataset.view);}
  });
  document.getElementById("menuToggle").addEventListener("click",()=>document.getElementById("sidebar").classList.toggle("open"));
  document.getElementById("bannerDismiss").addEventListener("click",()=>document.querySelector(".demo-banner").remove());
  document.getElementById("helpButton").addEventListener("click",()=>window.alert("SIGMA runs on Kaia. Mining and staking actions require wallet approval. Contribution records remain review-gated."));
  const initial=location.hash.slice(1);if(labels[initial])show(initial);
  if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("./service-worker.js").catch(()=>{}));
})();
