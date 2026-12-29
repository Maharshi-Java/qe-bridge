Feature: Demo login
  Scenario: Start a guest session
    Given url 'https://demo.invalid/login'
    And request { mode: 'guest' }
    When method post
    Then status 200
    And match response.role == 'guest'
