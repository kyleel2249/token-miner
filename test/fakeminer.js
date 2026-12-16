// Stand-in for a GPU miner binary so the supervisor can be tested without a GPU.
if (process.argv.includes("--hang")) setInterval(() => {}, 1000);
else process.exit(1);
