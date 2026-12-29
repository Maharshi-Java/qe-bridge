Feature: Demo catalog
  Scenario: List items
    Given url 'https://demo.invalid/items'
    When method get
    Then status 200

  @lookup
  Scenario Outline: Find <id>
    Given url 'https://demo.invalid/items'
    And path <id>
    When method get
    Then status <code>

    @demo
    Examples: Known and missing
      | id | code |
      | 1  | 200  |
      | 99 | 404  |
