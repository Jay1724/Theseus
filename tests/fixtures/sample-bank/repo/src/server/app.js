var express = require('express');
var payments = require('./payments');
var config = require('./config');

var app = express();
app.use(express.json());

app.post('/v1/payments', function (req, res) {
  var result = payments.submitPayment(req.body.payment, req.body.account);
  res.status(result.status === 'ACCEPTED' ? 201 : 422).json(result);
});

app.listen(config.port);
