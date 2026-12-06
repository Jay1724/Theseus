// Legacy payment form: global browser script loaded with a <script> tag.
$(document).ready(function () {
  $('#pay').on('click', function () {
    var amount = $('#amount').val();
    $.ajax({
      url: 'http://api.example-bank.test/v1/payments',
      type: 'POST',
      async: false,
      data: { amount: amount },
      success: function (res) {
        $('#receipt').html('<b>Paid ' + res.reference + '</b>');
      },
    });
  });
});
