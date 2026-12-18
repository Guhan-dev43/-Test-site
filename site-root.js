// Which folder the server serves: the clean static build (dist/) when present, else the raw capture.
const fs = require('fs');
const path = require('path');
const dist = path.join(__dirname, 'dist');
const useDist = fs.existsSync(path.join(dist, 'index.html')) && process.env.SITE_SOURCE !== 'mirror';
module.exports = {
  useDist,
  ROOT: useDist ? dist : path.join(__dirname, 'mirror', 'maveric-systems.com'),
};
