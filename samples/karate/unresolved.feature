Feature: Review
  Scenario: Mixed checks
    Given url 'https://demo.invalid'
    When method get
    Then match response contains { name: '#string', age: '#? _ > 0' }
    And match response == '#unsupported'
    * custom operation
    * status 200

  Scenario Outline: Dynamic
    * url 'https://demo.invalid'
    * method get
    * status <status>

    Examples:
      | read('demo.json') |
