const webpack = require('webpack');

module.exports = (config) => {
  config.output = config.output || {};
  config.output.uniqueName = 'shoplite_order';
  config.output.publicPath = 'auto';
  config.output.scriptType = 'text/javascript';

  config.optimization = config.optimization || {};
  config.optimization.runtimeChunk = false;

  config.experiments = config.experiments || {};
  config.experiments.outputModule = false;

  config.plugins = config.plugins || [];
  config.plugins.push(
    new webpack.container.ModuleFederationPlugin({
      name: 'order',
      filename: 'remoteEntry.js',
      exposes: {
        './bootstrap': './src/bootstrap.ts',
      },
    })
  );

  return config;
};
