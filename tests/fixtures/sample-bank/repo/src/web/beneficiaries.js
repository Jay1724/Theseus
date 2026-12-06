var app = angular.module('bankApp', []);

app.controller('BeneficiaryCtrl', function ($scope, $http) {
  $http.get('/v1/beneficiaries').success(function (data) {
    $scope.beneficiaries = data;
  });
});
